import { eq, sql } from "drizzle-orm";
import { db, tokensTable, type Token } from "@workspace/db";
import { logger } from "../lib/logger.js";
import { safeDecrypt, safeEncrypt } from "../utils/crypto.js";
import { getCreds } from "./oauthCredentials.js";
import { getWorkspaceToken } from "./workspaceData.js";
import { getRefresher, registerRefresher, PermanentRefreshError } from "./refreshers/registry.js";
import { googleRefresher } from "./refreshers/google.js";

export {
  PermanentRefreshError,
  registerRefresher,
  getRefresher,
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
  if (!token || isUnusable(token)) return { kind: "not_connected" };

  if (token.status === "needs_reconnect") {
    return { kind: "needs_reconnect", reason: token.statusReason ?? "expired" };
  }

  const refresher = getRefresher(platform);
  if (isFresh(token, marginFor(platform), now)) return { kind: "ok", token };

  if (!refresher) {
    // Only reachable once expired (margin 0): no way to renew (spec 5.7).
    return markNeedsReconnect(db, token, "expired", now);
  }

  return refreshTokenLocked(token.id, now);
}

/**
 * Refreshes one token under a row lock (`SELECT … FOR UPDATE`), so concurrent
 * callers (and other instances) wait and then reread the refreshed row instead
 * of calling the provider again.
 */
export async function refreshTokenLocked(tokenId: number, now: Date = new Date()): Promise<UsableToken> {
  return db.transaction(async (tx) => {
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
    // Someone else refreshed while we waited for the lock.
    if (isFresh(row, marginFor(row.platform), now)) return { kind: "ok", token: row } as const;

    if (!refresher || !row.refreshToken) {
      if (isExpired(row, now)) return markNeedsReconnect(tx, row, "expired", now);
      return { kind: "ok", token: row } as const;
    }

    const log = { platform: row.platform, workspaceId: row.workspaceId };
    try {
      const creds = await getCreds(row.platform);
      if (!creds) throw new Error("oauth_not_configured");

      const plain: Token = {
        ...row,
        accessToken: safeDecrypt(row.accessToken),
        refreshToken: safeDecrypt(row.refreshToken),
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
      // Transient: keep `active`, count the failure, retry on the next use/sweep.
      await tx
        .update(tokensTable)
        .set({ refreshFailures: sql`${tokensTable.refreshFailures} + 1`, updatedAt: now })
        .where(eq(tokensTable.id, row.id));
      logger.warn(
        { ...log, result: "transient_failure", error: err instanceof Error ? err.message : "unknown" },
        "token lifecycle: refresh failed, will retry",
      );
      if (isExpired(row, now)) return { kind: "needs_reconnect", reason: "expired" } as const;
      return { kind: "ok", token: row } as const;
    }
  });
}
