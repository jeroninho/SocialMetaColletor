import request from "supertest";
import type { Express } from "express";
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
 * Platform, dashboard, comparator, scheduler and metadata routes sit behind
 * adminMiddleware (routes/index.ts). A JWT carrying role=admin passes without
 * a DB lookup, so tests do not need to mock the users table.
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

/** A supertest agent that sends an admin Authorization header on every request. */
export function asAdmin(app: Express) {
  return request.agent(app).set("Authorization", bearerForAdmin());
}

/**
 * GET /api/auth/:platform/connect requires a single-use nonce issued by
 * POST /api/auth/connect-nonce (admin only).
 */
export async function connectNonce(app: Express): Promise<string> {
  const res = await request(app)
    .post("/api/auth/connect-nonce")
    .set("Authorization", bearerForAdmin());
  if (res.status !== 200 || typeof res.body?.nonce !== "string") {
    throw new Error(`connect-nonce failed: ${res.status} ${JSON.stringify(res.body)}`);
  }
  return res.body.nonce;
}
