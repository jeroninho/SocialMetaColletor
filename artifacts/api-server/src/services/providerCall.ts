import type { Response } from "express";
import type { Token } from "@workspace/db";
import { HttpError } from "../utils/http.js";
import { refreshTokenLocked } from "./tokenLifecycle.js";

/**
 * The provider rejected the token and the forced refresh says the grant is
 * dead: the user has to reconnect (spec goal 4). Routes answer 409, the
 * dashboard reports the platform as `needsReconnect`.
 */
export class NeedsReconnectError extends Error {
  constructor(readonly platform: string, readonly reason: string) {
    super(`needs_reconnect: ${reason}`);
    this.name = "NeedsReconnectError";
  }
}

/** The provider says the access token itself is invalid (revoked or invalidated before `expires_at`). */
export function isInvalidTokenError(err: unknown): boolean {
  return err instanceof HttpError && err.status === 401;
}

/**
 * Runs a provider call with the token; when the provider answers 401, forces
 * a refresh of that token (row lock + transient backoff still apply) and:
 * - refresh ok with a new access token → retries the call exactly once;
 * - grant dead → throws `NeedsReconnectError` (the row is already persisted as needs_reconnect);
 * - no new token (backoff, transient failure, row gone) → rethrows the original error.
 * Used by every Google data path (YouTube routes, dashboard) so the page heals
 * or shows "Precisa reconectar" right away instead of waiting for expiry.
 */
export async function withTokenRetry<T>(token: Token, call: (token: Token) => Promise<T>): Promise<T> {
  try {
    return await call(token);
  } catch (err) {
    if (!isInvalidTokenError(err)) throw err;
    const refreshed = await refreshTokenLocked(token.id, new Date(), {
      force: true,
      staleAccessToken: token.accessToken,
    });
    if (refreshed.kind === "needs_reconnect") throw new NeedsReconnectError(token.platform, refreshed.reason);
    if (refreshed.kind !== "ok" || refreshed.token.accessToken === token.accessToken) throw err;
    return call(refreshed.token);
  }
}

/**
 * Answers a failed provider call: 409 `{error:"needs_reconnect",platform,reason}`
 * (same shape as `requireConnectedToken`) or 502 with the given stable body.
 * The provider's own message never reaches the client.
 */
export function sendProviderFailure(res: Response, err: unknown, body: Record<string, unknown>): void {
  if (err instanceof NeedsReconnectError) {
    res.status(409).json({ error: "needs_reconnect", platform: err.platform, reason: err.reason });
    return;
  }
  res.status(502).json(body);
}
