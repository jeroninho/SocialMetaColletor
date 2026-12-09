import type { Request, Response, NextFunction, RequestHandler } from "express";
import type { WorkspaceRole } from "@workspace/db";
import { verifyToken } from "../utils/jwt.js";
import { getMembershipRole, roleAtLeast } from "../services/membership.js";

declare global {
  namespace Express {
    interface Request {
      workspace?: { id: string; role: WorkspaceRole };
    }
  }
}

export async function workspaceContext(req: Request, res: Response, next: NextFunction): Promise<void> {
  if (!req.user) {
    const authHeader = req.headers.authorization;
    if (!authHeader?.startsWith("Bearer ")) {
      res.status(401).json({ error: "unauthorized", message: "Missing or malformed Authorization header." });
      return;
    }
    try {
      req.user = verifyToken(authHeader.slice(7));
    } catch {
      res.status(401).json({ error: "unauthorized", message: "Invalid or expired token." });
      return;
    }
  }

  const raw = req.headers["x-workspace-id"];
  const workspaceId = (Array.isArray(raw) ? raw[0] : raw)?.trim();
  if (!workspaceId) {
    res.status(400).json({ error: "workspace_required", message: "X-Workspace-Id header is required." });
    return;
  }

  try {
    const role = await getMembershipRole(req.user.sub, workspaceId);
    if (!role) {
      res.status(404).json({ error: "workspace_not_found", message: "Workspace not found." });
      return;
    }
    req.workspace = { id: workspaceId, role };
    next();
  } catch (err) {
    req.log?.error?.({ err }, "workspaceContext membership lookup failed");
    res.status(500).json({ error: "internal_error" });
  }
}

export function requireRole(min: "editor" | "owner"): RequestHandler {
  return (req, res, next) => {
    if (!req.workspace || !roleAtLeast(req.workspace.role, min)) {
      res.status(403).json({ error: "forbidden", message: `Requires ${min} role in this workspace.` });
      return;
    }
    next();
  };
}
