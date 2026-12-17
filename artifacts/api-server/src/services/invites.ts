import { createHash, randomBytes, randomUUID } from "node:crypto";
import { and, eq, gt, isNull } from "drizzle-orm";
import {
  db,
  workspaceInvitesTable,
  workspaceMembersTable,
  workspacesTable,
  type WorkspaceInvite,
  type WorkspaceRole,
} from "@workspace/db";

export const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export type InviteErrorCode =
  | "invite_not_found"
  | "invite_expired"
  | "invite_used"
  | "invite_revoked";

export class InviteError extends Error {
  readonly status: number;
  constructor(public readonly code: InviteErrorCode) {
    super(code);
    this.name = "InviteError";
    this.status = code === "invite_not_found" ? 404 : 410;
  }
}

export function hashInviteToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export async function createInvite(input: {
  workspaceId: string;
  role: "editor" | "viewer";
  createdBy: string;
}): Promise<{ invite: WorkspaceInvite; token: string }> {
  const token = randomBytes(32).toString("base64url");
  const [invite] = await db
    .insert(workspaceInvitesTable)
    .values({
      id: randomUUID(),
      workspaceId: input.workspaceId,
      tokenHash: hashInviteToken(token),
      role: input.role,
      createdBy: input.createdBy,
      expiresAt: new Date(Date.now() + INVITE_TTL_MS),
    })
    .returning();
  return { invite: invite!, token };
}

function assertUsable(invite: WorkspaceInvite): void {
  if (invite.revokedAt) throw new InviteError("invite_revoked");
  if (invite.acceptedAt) throw new InviteError("invite_used");
  if (invite.expiresAt.getTime() <= Date.now()) throw new InviteError("invite_expired");
}

export async function previewInvite(
  token: string,
): Promise<{ workspaceName: string; role: "editor" | "viewer"; expiresAt: Date }> {
  const [row] = await db
    .select({ invite: workspaceInvitesTable, workspaceName: workspacesTable.name })
    .from(workspaceInvitesTable)
    .innerJoin(workspacesTable, eq(workspacesTable.id, workspaceInvitesTable.workspaceId))
    .where(eq(workspaceInvitesTable.tokenHash, hashInviteToken(token)))
    .limit(1);
  if (!row) throw new InviteError("invite_not_found");
  assertUsable(row.invite);
  return {
    workspaceName: row.workspaceName,
    role: row.invite.role as "editor" | "viewer",
    expiresAt: row.invite.expiresAt,
  };
}

export async function acceptInvite(
  token: string,
  userId: string,
): Promise<{ workspaceId: string; role: WorkspaceRole; alreadyMember: boolean }> {
  const tokenHash = hashInviteToken(token);
  return db.transaction(async (tx) => {
    const [invite] = await tx
      .select()
      .from(workspaceInvitesTable)
      .where(eq(workspaceInvitesTable.tokenHash, tokenHash))
      .limit(1);
    if (!invite) throw new InviteError("invite_not_found");
    assertUsable(invite);

    // Atomic single-use claim: only one concurrent accept can flip accepted_at.
    const claimed = await tx
      .update(workspaceInvitesTable)
      .set({ acceptedBy: userId, acceptedAt: new Date() })
      .where(
        and(
          eq(workspaceInvitesTable.id, invite.id),
          isNull(workspaceInvitesTable.acceptedAt),
          isNull(workspaceInvitesTable.revokedAt),
          gt(workspaceInvitesTable.expiresAt, new Date()),
        ),
      )
      .returning({ id: workspaceInvitesTable.id });
    if (claimed.length === 0) throw new InviteError("invite_used");

    const [existing] = await tx
      .select({ role: workspaceMembersTable.role })
      .from(workspaceMembersTable)
      .where(
        and(
          eq(workspaceMembersTable.workspaceId, invite.workspaceId),
          eq(workspaceMembersTable.userId, userId),
        ),
      )
      .limit(1);
    if (existing) {
      return {
        workspaceId: invite.workspaceId,
        role: existing.role as WorkspaceRole,
        alreadyMember: true,
      };
    }

    const inserted = await tx
      .insert(workspaceMembersTable)
      .values({ workspaceId: invite.workspaceId, userId, role: invite.role })
      .onConflictDoNothing()
      .returning({ role: workspaceMembersTable.role });
    if (inserted.length === 0) {
      // A concurrent accept already made this user a member; keep their role.
      const [current] = await tx
        .select({ role: workspaceMembersTable.role })
        .from(workspaceMembersTable)
        .where(
          and(
            eq(workspaceMembersTable.workspaceId, invite.workspaceId),
            eq(workspaceMembersTable.userId, userId),
          ),
        )
        .limit(1);
      return {
        workspaceId: invite.workspaceId,
        role: (current?.role ?? invite.role) as WorkspaceRole,
        alreadyMember: true,
      };
    }
    return {
      workspaceId: invite.workspaceId,
      role: invite.role as WorkspaceRole,
      alreadyMember: false,
    };
  });
}
