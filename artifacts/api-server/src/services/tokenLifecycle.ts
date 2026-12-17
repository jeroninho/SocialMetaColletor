import { eq, sql } from "drizzle-orm";
import { db, tokensTable, type Token } from "@workspace/db";
import { logger } from "../lib/logger.js";
import { safeEncrypt, tryDecrypt } from "../utils/crypto.js";
import { errorFields } from "../utils/errorFields.js";
import { getCreds } from "./oauthCredentials.js";
import { getWorkspaceToken } from "./workspaceData.js";
import { getRefresher, registerRefresher, PermanentRefreshError } from "./refreshers/registry.js";
import { googleRefresher } from "./refreshers/google.js";

export {
  PermanentRefreshError,
  registerRefresher,
  getRefresher,
  refresherPlatforms,
  type RefreshResult,
  type Refresher,
} from "./refreshers/registry.js";

// YouTube and GA4 share the same Google OAuth client.
registerRefresher("youtube", googleRefresher);
registerRefresher("ga4", googleRefresher);

/** `token` is the stored row: access/refresh tokens stay encrypted, as before. */
export type UsableToken =
  | { kind: "ok"; token: Token }
  | { kind: "needs_reconnect"; reason: string }
  | { kind: "not_connected" };

/** Bound on how long a caller waits for another caller's refresh (row lock). */
const DEFAULT_LOCK_TIMEOUT_MS = 15_000;
/** Transient-failure backoff: 30s, 60s, 120s ... capped at the 15-minute sweep interval. */
export const TRANSIENT_BACKOFF_BASE_MS = 30_000;
export const TRANSIENT_BACKOFF_MAX_MS = 15 * 60_000;
/** Postgres `lock_not_available` (raised when `lock_timeout` expires). */
const PG_LOCK_NOT_AVAILABLE = "55P03";

function lockTimeoutMs(): number {
  const raw = Number(process.env["TOKEN_REFRESH_LOCK_TIMEOUT_MS"]);
  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : DEFAULT_LOCK_TIMEOUT_MS;
}

export function transientBackoffMs(refreshFailures: number): number {
  if (refreshFailures <= 0) return 0;
  return Math.min(TRANSIENT_BACKOFF_BASE_MS * 2 ** (refreshFailures - 1), TRANSIENT_BACKOFF_MAX_MS);
}

/** Margin of a platform; platforms without a refresher only react once expired. */
function marginFor(platform: string): number {
  return getRefresher(platform)?.marginMs ?? 0;
}

/** True when the token has no expiry or more time left than the margin. */
function isFresh(token: Token, marginMs: number, now: Date): boolean {
  return !token.expiresAt || token.expiresAt.getTime() - now.getTime() > marginMs;
}

function isExpired(token: Token, now: Date): boolean {
  return !!token.expiresAt && token.expiresAt.getTime() <= now.getTime();
}

function isUnusable(token: Token | undefined): boolean {
  return !token?.connected || !token.accessToken;
}

/**
 * SQL twin of `inBackoff` (same rule: refresh_failures > 0 and
 * now - updated_at < min(base * 2^(failures-1), max)), built from the same
 * constants so the sweep can exclude backoff rows before applying its LIMIT.
 * The exponent is clamped (2^30 * base is far above the cap) to avoid float overflow.
 * `now` is bound as UTC, matching how Drizzle stores `timestamp` columns.
 */
export function inBackoffSql(now: Date) {
  return sql<boolean>`(${tokensTable.refreshFailures} > 0
    AND ${tokensTable.updatedAt} IS NOT NULL
    AND (${now.toISOString()}::timestamp - ${tokensTable.updatedAt})
      < LEAST(${TRANSIENT_BACKOFF_BASE_MS}::float8 * power(2, LEAST(${tokensTable.refreshFailures} - 1, 30)),
              ${TRANSIENT_BACKOFF_MAX_MS}::float8) * interval '1 millisecond')`;
}

/** True while the last transient failure is inside its backoff window. */
export function inBackoff(token: Token, now: Date): boolean {
  const failures = token.refreshFailures ?? 0;
  if (failures <= 0 || !token.updatedAt) return false;
  return now.getTime() - token.updatedAt.getTime() < transientBackoffMs(failures);
}

/**
 * Outcome when the token could not be refreshed right now but is not dead:
 * the current token while it still works, otherwise needs_reconnect (not persisted).
 */
function transientOutcome(token: Token, now: Date): UsableToken {
  if (isExpired(token, now)) return { kind: "needs_reconnect", reason: "expired" };
  return { kind: "ok", token };
}

async function markNeedsReconnect(
  executor: Pick<typeof db, "update">,
  token: Token,
  reason: string,
  now: Date,
): Promise<UsableToken> {
  await executor
    .update(tokensTable)
    .set({ status: "needs_reconnect", statusReason: reason, updatedAt: now })
    .where(eq(tokensTable.id, token.id));
  logger.info(
    { platform: token.platform, workspaceId: token.workspaceId, result: "needs_reconnect", reason },
    "token lifecycle: connection needs reconnect",
  );
  return { kind: "needs_reconnect", reason };
}

/**
 * Single read point for tokens (spec 5.2): returns the token ready to use,
 * refreshing it first when it is inside the platform's margin.
 */
export async function getUsableToken(
  workspaceId: string,
  platform: string,
  now: Date = new Date(),
): Promise<UsableToken> {
  const token = await getWorkspaceToken(workspaceId, platform);
  return resolveUsableToken(token, now);
}

/**
 * Same as `getUsableToken`, for a row the caller already read (e.g. the
 * dashboard, which lists every token of the workspace in one query).
 */
export async function resolveUsableToken(
  token: Token | undefined,
  now: Date = new Date(),
): Promise<UsableToken> {
  if (!token || isUnusable(token)) return { kind: "not_connected" };

  if (token.status === "needs_reconnect") {
    return { kind: "needs_reconnect", reason: token.statusReason ?? "expired" };
  }

  const refresher = getRefresher(token.platform);
  if (isFresh(token, marginFor(token.platform), now)) return { kind: "ok", token };

  if (!refresher) {
    // Only reachable once expired (margin 0): no way to renew (spec 5.7).
    return markNeedsReconnect(db, token, "expired", now);
  }

  // Cheap pre-check: a recent transient failure means no new attempt yet.
  if (inBackoff(token, now)) return transientOutcome(token, now);

  return refreshTokenLocked(token.id, now);
}

/**
 * Refreshes one token under a row lock (`SELECT … FOR UPDATE`), so concurrent
 * callers (and other instances) wait and then reread the refreshed row instead
 * of calling the provider again. Every query of the lock holder runs on the
 * transaction's own connection (no second pool connection while locked), and
 * waiters give up after `lock_timeout`.
 */
export async function refreshTokenLocked(
  tokenId: number,
  now: Date = new Date(),
  opts: RefreshOptions = {},
): Promise<UsableToken> {
  try {
    return await refreshInTransaction(tokenId, now, opts);
  } catch (err) {
    // Lock wait timed out (or the transaction failed): never block the caller,
    // answer from the current row without touching it.
    const code = (err as { code?: string; cause?: { code?: string } })?.code
      ?? (err as { cause?: { code?: string } })?.cause?.code;
    const [row] = await db.select().from(tokensTable).where(eq(tokensTable.id, tokenId)).limit(1);
    logger.warn(
      {
        platform: row?.platform,
        workspaceId: row?.workspaceId,
        result: code === PG_LOCK_NOT_AVAILABLE ? "lock_timeout" : "refresh_error",
        ...errorFields(err),
      },
      "token lifecycle: refresh not completed, using current token state",
    );
    if (!row || isUnusable(row)) return { kind: "not_connected" };
    if (row.status === "needs_reconnect") {
      return { kind: "needs_reconnect", reason: row.statusReason ?? "expired" };
    }
    return transientOutcome(row, now);
  }
}

export type RefreshOptions = {
  /** Extra time added to the platform margin when deciding the token is still fresh (the sweep looks ahead). */
  extraMarginMs?: number;
  /**
   * Refresh even if `expires_at` says the token is fresh: the provider just
   * answered 401 for it (revoked or invalidated early). Still takes the row
   * lock and still respects the transient backoff.
   */
  force?: boolean;
  /**
   * With `force`: the stored (encrypted) access token the provider rejected.
   * If the row no longer holds it, someone refreshed while we waited for the
   * lock, so the freshness check applies again (no second provider call).
   */
  staleAccessToken?: string;
};

/** The stored refresh token could not be decrypted (missing/wrong TOKEN_SECRET): transient, never sent. */
class DecryptFailedError extends Error {
  constructor() {
    super("decrypt_failed");
    this.name = "DecryptFailedError";
  }
}

async function refreshInTransaction(tokenId: number, now: Date, opts: RefreshOptions): Promise<UsableToken> {
  return db.transaction(async (tx) => {
    // SET LOCAL does not accept bind parameters; the value is a validated integer.
    await tx.execute(sql.raw(`SET LOCAL lock_timeout = '${lockTimeoutMs()}ms'`));

    const [row] = await tx
      .select()
      .from(tokensTable)
      .where(eq(tokensTable.id, tokenId))
      .for("update");

    if (!row || isUnusable(row)) return { kind: "not_connected" } as const;
    if (row.status === "needs_reconnect") {
      return { kind: "needs_reconnect", reason: row.statusReason ?? "expired" } as const;
    }

    const refresher = getRefresher(row.platform);
    const forced = !!opts.force
      && (opts.staleAccessToken === undefined || row.accessToken === opts.staleAccessToken);
    // Someone else refreshed while we waited for the lock.
    if (!forced && isFresh(row, marginFor(row.platform) + (opts.extraMarginMs ?? 0), now)) {
      return { kind: "ok", token: row } as const;
    }

    if (!refresher || !row.refreshToken) {
      if (isExpired(row, now)) return markNeedsReconnect(tx, row, "expired", now);
      return { kind: "ok", token: row } as const;
    }

    // Someone else just failed transiently: back off instead of calling the provider again.
    if (inBackoff(row, now)) return transientOutcome(row, now);

    const log = { platform: row.platform, workspaceId: row.workspaceId };
    try {
      // Read on the transaction's connection: the lock holder must not need a second one.
      const creds = await getCreds(row.platform, tx);
      if (!creds) throw new Error("oauth_not_configured");

      // Strict: ciphertext we cannot open is never sent to the provider (it
      // would answer invalid_grant and the grant would be judged dead).
      const refreshPlain = tryDecrypt(row.refreshToken);
      if (refreshPlain === null) throw new DecryptFailedError();
      const plain: Token = {
        ...row,
        // Refreshers only need the refresh token; never pass on undecryptable ciphertext.
        accessToken: tryDecrypt(row.accessToken) ?? "",
        refreshToken: refreshPlain,
      };
      const result = await refresher.refresh(plain, creds);

      const [updated] = await tx
        .update(tokensTable)
        .set({
          accessToken: safeEncrypt(result.accessToken),
          ...(result.refreshToken ? { refreshToken: safeEncrypt(result.refreshToken) } : {}),
          expiresAt: result.expiresAt,
          ...(result.scope ? { scope: result.scope } : {}),
          status: "active",
          statusReason: null,
          refreshFailures: 0,
          lastRefreshedAt: now,
          updatedAt: now,
        })
        .where(eq(tokensTable.id, row.id))
        .returning();
      logger.info({ ...log, result: "refreshed" }, "token lifecycle: token refreshed");
      return { kind: "ok", token: updated ?? row } as const;
    } catch (err) {
      if (err instanceof PermanentRefreshError) {
        return markNeedsReconnect(tx, row, err.reason, now);
      }
      // Transient: keep `active`, count the failure and stamp updatedAt (starts the backoff).
      await tx
        .update(tokensTable)
        .set({ refreshFailures: sql`${tokensTable.refreshFailures} + 1`, updatedAt: now })
        .where(eq(tokensTable.id, row.id));
      if (err instanceof DecryptFailedError) {
        logger.error(
          { ...log, result: "transient_failure", reason: "decrypt_failed" },
          "token lifecycle: stored refresh token cannot be decrypted (check TOKEN_SECRET); provider not called",
        );
      } else {
        logger.warn(
          { ...log, result: "transient_failure", ...errorFields(err) },
          "token lifecycle: refresh failed, will retry after backoff",
        );
      }
      return transientOutcome(row, now);
    }
  });
}
