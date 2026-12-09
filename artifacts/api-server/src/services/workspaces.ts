import { randomUUID } from "node:crypto";
import { and, count, eq, sql } from "drizzle-orm";
import {
  db,
  workspacesTable,
  workspaceMembersTable,
  type Workspace,
  type WorkspaceRole,
} from "@workspace/db";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
export type DbOrTx = typeof db | Tx;

/** Creates a workspace and registers `ownerId` as its owner. Pass a tx to be atomic with other writes. */
export async function createWorkspace(
  exec: DbOrTx,
  input: { name: string; ownerId: string },
): Promise<Workspace> {
  const id = randomUUID();
  const [workspace] = await exec
    .insert(workspacesTable)
    .values({ id, name: input.name, createdBy: input.ownerId })
    .returning();
  await exec
    .insert(workspaceMembersTable)
    .values({ workspaceId: id, userId: input.ownerId, role: "owner" });
  return workspace!;
}

/** Creates "Pessoal de {nome}" when the user belongs to no workspace. */
export async function ensureWorkspaceForUser(userId: string, nome: string): Promise<void> {
  await db.transaction(async (tx) => {
    // Serialize per user so concurrent calls cannot both create a personal workspace.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${userId}))`);
    const existing = await tx
      .select({ workspaceId: workspaceMembersTable.workspaceId })
      .from(workspaceMembersTable)
      .where(eq(workspaceMembersTable.userId, userId))
      .limit(1);
    if (existing.length > 0) return;
    await createWorkspace(tx, { name: `Pessoal de ${nome}`, ownerId: userId });
  });
}

export async function listUserWorkspaces(
  userId: string,
): Promise<{ id: string; name: string; role: WorkspaceRole }[]> {
  const rows = await db
    .select({
      id: workspacesTable.id,
      name: workspacesTable.name,
      role: workspaceMembersTable.role,
    })
    .from(workspaceMembersTable)
    .innerJoin(workspacesTable, eq(workspacesTable.id, workspaceMembersTable.workspaceId))
    .where(eq(workspaceMembersTable.userId, userId))
    .orderBy(workspacesTable.createdAt);
  return rows.map((r) => ({ id: r.id, name: r.name, role: r.role as WorkspaceRole }));
}

export async function countOwners(workspaceId: string, exec: DbOrTx = db): Promise<number> {
  const [row] = await exec
    .select({ n: count() })
    .from(workspaceMembersTable)
    .where(
      and(
        eq(workspaceMembersTable.workspaceId, workspaceId),
        eq(workspaceMembersTable.role, "owner"),
      ),
    );
  return Number(row?.n ?? 0);
}
