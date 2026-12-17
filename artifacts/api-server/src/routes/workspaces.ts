import { Router, type Request, type Response, type NextFunction, type RequestHandler } from "express";
import { and, eq, gt, isNull } from "drizzle-orm";
import { z } from "zod";
import {
  db,
  usersTable,
  workspacesTable,
  workspaceMembersTable,
  workspaceInvitesTable,
  type WorkspaceRole,
} from "@workspace/db";
import { authMiddleware } from "../middleware/auth.js";
import { getMembershipRole, roleAtLeast } from "../services/membership.js";
import {
  countOwners,
  createWorkspace,
  ensureWorkspaceForUser,
  listUserWorkspaces,
} from "../services/workspaces.js";
import { createInvite } from "../services/invites.js";
import { getBaseUrl } from "../utils/base-url.js";

const router = Router();

const NameBody = z.object({
  name: z.string().trim().min(1).max(80),
});
const RoleBody = z.object({ role: z.enum(["owner", "editor", "viewer"]) });
const InviteBody = z.object({ role: z.enum(["editor", "viewer"]) });

function validationError(res: Response, error: z.ZodError): void {
  res.status(400).json({ error: "validation_error", issues: error.issues });
}

/**
 * The :id in the URL is the source of truth (X-Workspace-Id is ignored here).
 * Non-members get 404 so the workspace's existence is not revealed.
 */
function memberOf(min: WorkspaceRole): RequestHandler {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = String(req.params["id"]);
      const role = await getMembershipRole(req.user!.sub, id);
      if (!role) {
        res.status(404).json({ error: "workspace_not_found", message: "Workspace not found." });
        return;
      }
      if (!roleAtLeast(role, min)) {
        res.status(403).json({ error: "forbidden", message: `Requires ${min} role in this workspace.` });
        return;
      }
      req.workspace = { id, role };
      next();
    } catch (err) {
      req.log.error({ err }, "workspace membership check failed");
      res.status(500).json({ error: "internal_error" });
    }
  };
}

function lastOwner(res: Response): void {
  res.status(409).json({ error: "last_owner", message: "A workspace must keep at least one owner." });
}

router.get("/workspaces", authMiddleware, async (req, res) => {
  try {
    const userId = req.user!.sub;
    let workspaces = await listUserWorkspaces(userId);
    if (workspaces.length === 0) {
      await ensureWorkspaceForUser(userId, req.user!.nome);
      workspaces = await listUserWorkspaces(userId);
    }
    res.json({ workspaces });
  } catch (err) {
    req.log.error({ err }, "Error listing workspaces");
    res.status(500).json({ error: "internal_error" });
  }
});

router.post("/workspaces", authMiddleware, async (req, res) => {
  const parsed = NameBody.safeParse(req.body);
  if (!parsed.success) return validationError(res, parsed.error);
  try {
    const ws = await createWorkspace(db, { name: parsed.data.name, ownerId: req.user!.sub });
    res.status(201).json({ workspace: { id: ws.id, name: ws.name, role: "owner" } });
  } catch (err) {
    req.log.error({ err }, "Error creating workspace");
    res.status(500).json({ error: "internal_error" });
  }
});

router.patch("/workspaces/:id", authMiddleware, memberOf("owner"), async (req, res) => {
  const parsed = NameBody.safeParse(req.body);
  if (!parsed.success) return validationError(res, parsed.error);
  try {
    const [ws] = await db
      .update(workspacesTable)
      .set({ name: parsed.data.name, updatedAt: new Date() })
      .where(eq(workspacesTable.id, req.workspace!.id))
      .returning();
    res.json({ workspace: { id: ws!.id, name: ws!.name, role: req.workspace!.role } });
  } catch (err) {
    req.log.error({ err }, "Error renaming workspace");
    res.status(500).json({ error: "internal_error" });
  }
});

router.delete("/workspaces/:id", authMiddleware, memberOf("owner"), async (req, res) => {
  try {
    await db.delete(workspacesTable).where(eq(workspacesTable.id, req.workspace!.id));
    res.status(204).end();
  } catch (err) {
    req.log.error({ err }, "Error deleting workspace");
    res.status(500).json({ error: "internal_error" });
  }
});

router.get("/workspaces/:id/members", authMiddleware, memberOf("viewer"), async (req, res) => {
  try {
    const rows = await db
      .select({
        userId: workspaceMembersTable.userId,
        nome: usersTable.nome,
        email: usersTable.email,
        role: workspaceMembersTable.role,
        joinedAt: workspaceMembersTable.createdAt,
      })
      .from(workspaceMembersTable)
      .innerJoin(usersTable, eq(usersTable.id, workspaceMembersTable.userId))
      .where(eq(workspaceMembersTable.workspaceId, req.workspace!.id))
      .orderBy(workspaceMembersTable.createdAt);
    res.json({ members: rows });
  } catch (err) {
    req.log.error({ err }, "Error listing members");
    res.status(500).json({ error: "internal_error" });
  }
});

router.patch("/workspaces/:id/members/:userId", authMiddleware, memberOf("owner"), async (req, res) => {
  const parsed = RoleBody.safeParse(req.body);
  if (!parsed.success) return validationError(res, parsed.error);
  const workspaceId = req.workspace!.id;
  const targetId = String(req.params["userId"]);
  const newRole = parsed.data.role;
  try {
    const result = await db.transaction(async (tx) => {
      // Serialize concurrent owner changes on this workspace.
      await tx
        .select({ id: workspacesTable.id })
        .from(workspacesTable)
        .where(eq(workspacesTable.id, workspaceId))
        .for("update");
      const [target] = await tx
        .select({ role: workspaceMembersTable.role })
        .from(workspaceMembersTable)
        .where(
          and(
            eq(workspaceMembersTable.workspaceId, workspaceId),
            eq(workspaceMembersTable.userId, targetId),
          ),
        )
        .limit(1);
      if (!target) return "not_member" as const;
      if (target.role === "owner" && newRole !== "owner" && (await countOwners(workspaceId, tx)) <= 1) {
        return "last_owner" as const;
      }
      await tx
        .update(workspaceMembersTable)
        .set({ role: newRole })
        .where(
          and(
            eq(workspaceMembersTable.workspaceId, workspaceId),
            eq(workspaceMembersTable.userId, targetId),
          ),
        );
      return "ok" as const;
    });
    if (result === "not_member") {
      res.status(404).json({ error: "member_not_found", message: "Member not found." });
    } else if (result === "last_owner") {
      lastOwner(res);
    } else {
      res.json({ member: { userId: targetId, role: newRole } });
    }
  } catch (err) {
    req.log.error({ err }, "Error changing member role");
    res.status(500).json({ error: "internal_error" });
  }
});

router.delete("/workspaces/:id/members/:userId", authMiddleware, memberOf("viewer"), async (req, res) => {
  const workspaceId = req.workspace!.id;
  const targetId = String(req.params["userId"]);
  const isSelf = targetId === req.user!.sub;
  if (!isSelf && req.workspace!.role !== "owner") {
    res.status(403).json({ error: "forbidden", message: "Requires owner role in this workspace." });
    return;
  }
  try {
    const result = await db.transaction(async (tx) => {
      await tx
        .select({ id: workspacesTable.id })
        .from(workspacesTable)
        .where(eq(workspacesTable.id, workspaceId))
        .for("update");
      const [target] = await tx
        .select({ role: workspaceMembersTable.role })
        .from(workspaceMembersTable)
        .where(
          and(
            eq(workspaceMembersTable.workspaceId, workspaceId),
            eq(workspaceMembersTable.userId, targetId),
          ),
        )
        .limit(1);
      if (!target) return "not_member" as const;
      if (target.role === "owner" && (await countOwners(workspaceId, tx)) <= 1) {
        return "last_owner" as const;
      }
      await tx
        .delete(workspaceMembersTable)
        .where(
          and(
            eq(workspaceMembersTable.workspaceId, workspaceId),
            eq(workspaceMembersTable.userId, targetId),
          ),
        );
      return "ok" as const;
    });
    if (result === "not_member") {
      res.status(404).json({ error: "member_not_found", message: "Member not found." });
    } else if (result === "last_owner") {
      lastOwner(res);
    } else {
      res.status(204).end();
    }
  } catch (err) {
    req.log.error({ err }, "Error removing member");
    res.status(500).json({ error: "internal_error" });
  }
});

router.post("/workspaces/:id/invites", authMiddleware, memberOf("owner"), async (req, res) => {
  const parsed = InviteBody.safeParse(req.body);
  if (!parsed.success) return validationError(res, parsed.error);
  try {
    // Same validated base as the OAuth redirects (absolute http(s) only); checked before
    // creating the invite so a misconfiguration does not leave an unusable invite behind.
    const base = getBaseUrl();
    const { invite, token } = await createInvite({
      workspaceId: req.workspace!.id,
      role: parsed.data.role,
      createdBy: req.user!.sub,
    });
    res.status(201).json({
      invite: { id: invite.id, role: invite.role, expiresAt: invite.expiresAt },
      url: `${base}/convite/${token}`,
    });
  } catch (err) {
    req.log.error({ err }, "Error creating invite");
    res.status(500).json({ error: "internal_error" });
  }
});

router.get("/workspaces/:id/invites", authMiddleware, memberOf("owner"), async (req, res) => {
  try {
    const invites = await db
      .select({
        id: workspaceInvitesTable.id,
        role: workspaceInvitesTable.role,
        expiresAt: workspaceInvitesTable.expiresAt,
        createdAt: workspaceInvitesTable.createdAt,
      })
      .from(workspaceInvitesTable)
      .where(
        and(
          eq(workspaceInvitesTable.workspaceId, req.workspace!.id),
          isNull(workspaceInvitesTable.acceptedAt),
          isNull(workspaceInvitesTable.revokedAt),
          gt(workspaceInvitesTable.expiresAt, new Date()),
        ),
      )
      .orderBy(workspaceInvitesTable.createdAt);
    res.json({ invites });
  } catch (err) {
    req.log.error({ err }, "Error listing invites");
    res.status(500).json({ error: "internal_error" });
  }
});

router.delete("/workspaces/:id/invites/:inviteId", authMiddleware, memberOf("owner"), async (req, res) => {
  try {
    const revoked = await db
      .update(workspaceInvitesTable)
      .set({ revokedAt: new Date() })
      .where(
        and(
          eq(workspaceInvitesTable.id, String(req.params["inviteId"])),
          eq(workspaceInvitesTable.workspaceId, req.workspace!.id),
        ),
      )
      .returning({ id: workspaceInvitesTable.id });
    if (revoked.length === 0) {
      res.status(404).json({ error: "invite_not_found", message: "Invite not found." });
      return;
    }
    res.status(204).end();
  } catch (err) {
    req.log.error({ err }, "Error revoking invite");
    res.status(500).json({ error: "internal_error" });
  }
});

export default router;
