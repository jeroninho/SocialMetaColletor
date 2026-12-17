import request from "supertest";
import type { Express } from "express";
import type { WorkspaceRole } from "@workspace/db";
import { registerMembership } from "./memberships.js";
import { signToken, type JwtPayload } from "../../src/utils/jwt.js";

export function bearerForUser(payload: Partial<JwtPayload> & { sub: string }): string {
  const full: JwtPayload = {
    sub: payload.sub,
    email: payload.email ?? "user@example.com",
    nome: payload.nome ?? "Test User",
    role: payload.role ?? "user",
  };
  return `Bearer ${signToken(full)}`;
}

/**
 * Global admin JWT. Only /oauth-credentials still requires it.
 * A role=admin JWT passes without a DB lookup.
 */
export function bearerForAdmin(overrides: Partial<JwtPayload> = {}): string {
  return bearerForUser({
    sub: "admin-1",
    email: "admin@example.com",
    nome: "Admin",
    ...overrides,
    role: "admin",
  });
}

/** Admin agent, only for /oauth-credentials. Data routes use asMember. */
export function asAdmin(app: Express) {
  return request.agent(app).set("Authorization", bearerForAdmin());
}

/**
 * Agent acting as a workspace member: registers the fake membership (consumed
 * by the mocked getMembershipRole) and sends Authorization + X-Workspace-Id.
 */
export function asMember(
  app: Express,
  opts: { role?: WorkspaceRole; workspaceId?: string; userId?: string } = {},
) {
  const role = opts.role ?? "editor";
  const workspaceId = opts.workspaceId ?? "ws-test-1";
  const userId = opts.userId ?? "user-1";
  registerMembership(userId, workspaceId, role);
  return request
    .agent(app)
    .set("Authorization", bearerForUser({ sub: userId }))
    .set("X-Workspace-Id", workspaceId);
}

/**
 * GET /api/auth/:platform/connect requires a single-use nonce issued by
 * POST /api/auth/connect-nonce (workspace editor or above).
 */
export async function connectNonce(
  app: Express,
  opts: { role?: WorkspaceRole; workspaceId?: string; userId?: string } = {},
): Promise<string> {
  const res = await asMember(app, opts).post("/api/auth/connect-nonce");
  if (res.status !== 200 || typeof res.body?.nonce !== "string") {
    throw new Error(`connect-nonce failed: ${res.status} ${JSON.stringify(res.body)}`);
  }
  return res.body.nonce;
}
