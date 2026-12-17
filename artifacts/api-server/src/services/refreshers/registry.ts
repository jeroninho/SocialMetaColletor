import type { Token } from "@workspace/db";

/**
 * Types and registry of per-platform token refreshers (spec 5.2).
 * Kept apart from `tokenLifecycle.ts` so refreshers can import the error type
 * without a circular import.
 */

export type RefreshResult = {
  /** Plaintext access token; the lifecycle encrypts it before storing. */
  accessToken: string;
  /** Only present when the provider rotated the refresh token. */
  refreshToken?: string;
  expiresAt: Date;
  scope?: string;
};

export type PermanentRefreshReason = "revoked" | "refresh_expired";

/** The provider refused the refresh token for good: the user has to reconnect. */
export class PermanentRefreshError extends Error {
  readonly reason: PermanentRefreshReason;

  constructor(reason: PermanentRefreshReason, message?: string) {
    super(message ?? `refresh refused: ${reason}`);
    this.name = "PermanentRefreshError";
    this.reason = reason;
  }
}

export type Refresher = {
  /** Refresh once the token is this close (ms) to expiry. */
  marginMs: number;
  /**
   * `token` carries the plaintext access/refresh tokens (already decrypted by
   * the lifecycle). Throws `PermanentRefreshError` when the grant is dead;
   * any other error counts as transient.
   */
  refresh(token: Token, creds: { clientId: string; clientSecret: string }): Promise<RefreshResult>;
};

const refreshers = new Map<string, Refresher>();

export function registerRefresher(platform: string, r: Refresher): void {
  refreshers.set(platform, r);
}

/** Platforms that currently have a refresher registered. */
export function refresherPlatforms(): string[] {
  return [...refreshers.keys()];
}

export function getRefresher(platform: string): Refresher | undefined {
  return refreshers.get(platform);
}
