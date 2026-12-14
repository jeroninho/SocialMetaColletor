import { and, eq, inArray, isNotNull, lt, not, or, sql } from "drizzle-orm";
import { db, tokensTable, type Token } from "@workspace/db";
import { logger } from "../lib/logger.js";
import { deleteStaleOauthFlows } from "./oauthFlows.js";
// Importing the lifecycle registers the Google refresher (youtube, ga4).
import { getRefresher, inBackoffSql, refreshTokenLocked, refresherPlatforms } from "./tokenLifecycle.js";

/** Sweep interval; also the lookahead added to each platform's margin. */
export const SWEEP_INTERVAL_MS = 15 * 60_000;
/** Tokens handled per run (sequentially); the rest wait for the next run. */
export const SWEEP_BATCH_SIZE = 50;
/** Arbitrary constant key for `pg_try_advisory_xact_lock` (one sweep at a time across instances). */
export const TOKEN_SWEEP_LOCK_ID = 7_301_140_001;

export type SweepResult = {
  ran: boolean;
  refreshed: number;
  failed: number;
  markedReconnect: number;
  flowsDeleted: number;
};

const NOT_RAN: SweepResult = { ran: false, refreshed: 0, failed: 0, markedReconnect: 0, flowsDeleted: 0 };

type Executor = Pick<typeof db, "select">;

async function selectCandidates(executor: Executor, now: Date, batchSize: number): Promise<Token[]> {
  const platforms = refresherPlatforms();
  if (platforms.length === 0) return [];
  const perPlatform = platforms.map((platform) => {
    const cutoff = new Date(now.getTime() + (getRefresher(platform)?.marginMs ?? 0) + SWEEP_INTERVAL_MS);
    return and(eq(tokensTable.platform, platform), lt(tokensTable.expiresAt, cutoff));
  });
  return executor
    .select()
    .from(tokensTable)
    .where(
      and(
        eq(tokensTable.status, "active"),
        isNotNull(tokensTable.refreshToken),
        inArray(tokensTable.platform, platforms),
        or(...perPlatform),
        // Before the LIMIT: rows in backoff must not fill the batch and starve healthy ones.
        not(inBackoffSql(now)),
      ),
    )
    .orderBy(tokensTable.expiresAt)
    .limit(batchSize);
}

/**
 * Outcome is read from the row itself (`refreshTokenLocked` never throws and
 * returns a result that cannot tell "refreshed" from "still fine"): a new
 * `lastRefreshedAt` means refreshed, a higher `refreshFailures` means a
 * transient failure, `needs_reconnect` means the grant is dead.
 */
async function refreshAndClassify(before: Token, now: Date): Promise<"refreshed" | "failed" | "markedReconnect" | "none"> {
  // The sweep looks one interval ahead, so the row lock re-check must use the same window.
  await refreshTokenLocked(before.id, now, { extraMarginMs: SWEEP_INTERVAL_MS });
  const [after] = await db.select().from(tokensTable).where(eq(tokensTable.id, before.id)).limit(1);
  if (!after) return "none";
  if (after.status === "needs_reconnect" && before.status !== "needs_reconnect") return "markedReconnect";
  if (after.lastRefreshedAt?.getTime() !== before.lastRefreshedAt?.getTime()) return "refreshed";
  if ((after.refreshFailures ?? 0) > (before.refreshFailures ?? 0)) return "failed";
  return "none";
}

/**
 * One sweep: refreshes tokens close to expiry, then deletes stale login flows.
 * Guarded by a transaction-scoped advisory lock, so only one instance runs at a time.
 * Tokens are processed sequentially: the lock transaction holds one pool
 * connection and each refresh takes one more.
 */
export async function runTokenSweep(
  now: Date = new Date(),
  opts: { batchSize?: number } = {},
): Promise<SweepResult> {
  return db.transaction(async (tx) => {
    const lock = await tx.execute(sql`SELECT pg_try_advisory_xact_lock(${TOKEN_SWEEP_LOCK_ID}) AS locked`);
    if (!(lock.rows[0] as { locked?: boolean } | undefined)?.locked) {
      logger.info("token sweep: lock held elsewhere, skipping");
      return { ...NOT_RAN };
    }

    const result: SweepResult = { ran: true, refreshed: 0, failed: 0, markedReconnect: 0, flowsDeleted: 0 };
    const candidates = await selectCandidates(tx, now, opts.batchSize ?? SWEEP_BATCH_SIZE);

    for (const token of candidates) {
      try {
        const outcome = await refreshAndClassify(token, now);
        if (outcome !== "none") result[outcome] += 1;
      } catch (err) {
        result.failed += 1;
        logger.error(
          { tokenId: token.id, platform: token.platform, error: err instanceof Error ? err.message : "unknown" },
          "token sweep: unexpected error on one connection",
        );
      }
    }

    result.flowsDeleted = await deleteStaleOauthFlows(now);
    logger.info(
      { candidates: candidates.length, ...result },
      "token sweep: finished",
    );
    return result;
  });
}

/**
 * Runs a sweep now and then every 15 minutes. Returns a stop function.
 * Does nothing when `TOKEN_SWEEP_DISABLED=1` or `NODE_ENV=test`.
 */
export function startTokenSweep(): () => void {
  if (process.env["TOKEN_SWEEP_DISABLED"] === "1" || process.env["NODE_ENV"] === "test") {
    return () => {};
  }
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await runTokenSweep();
    } catch (err) {
      logger.error({ error: err instanceof Error ? err.message : "unknown" }, "token sweep: run failed");
    } finally {
      running = false;
    }
  };
  void tick();
  const timer = setInterval(() => void tick(), SWEEP_INTERVAL_MS);
  timer.unref();
  return () => clearInterval(timer);
}
