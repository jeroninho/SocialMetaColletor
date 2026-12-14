/**
 * Persistent, single-use OAuth flow handles (`oauth_flows`).
 *
 * Replaces the in-memory nonce/state Maps so a login survives a restart and
 * works across instances. Consumption is one atomic
 * `UPDATE … WHERE consumed_at IS NULL AND expires_at > now() RETURNING`, so a
 * handle can be used at most once even under concurrent requests.
 * Times are taken from the database clock (`now()`). The PKCE verifier is
 * stored with the same `safeEncrypt` the OAuth routes use for tokens.
 */
import { randomBytes } from "crypto";
import { and, eq, gt, isNull, lt, or, sql } from "drizzle-orm";
import { db, oauthFlowsTable, type OauthFlowKind } from "@workspace/db";
import { safeDecrypt, safeEncrypt } from "../utils/crypto.js";

const NONCE_TTL = sql`now() + interval '5 minutes'`;
const STATE_TTL = sql`now() + interval '10 minutes'`;
const STALE_AFTER_MS = 24 * 60 * 60 * 1000;

function newId(): string {
  return randomBytes(24).toString("hex");
}

async function consume(id: string, kind: OauthFlowKind) {
  const [row] = await db
    .update(oauthFlowsTable)
    .set({ consumedAt: sql`now()` })
    .where(
      and(
        eq(oauthFlowsTable.id, id),
        eq(oauthFlowsTable.kind, kind),
        isNull(oauthFlowsTable.consumedAt),
        gt(oauthFlowsTable.expiresAt, sql`now()`),
      ),
    )
    .returning();
  return row ?? null;
}

/** Single-use nonce for GET /auth/:platform/connect, valid for 5 minutes. */
export async function createConnectNonce(userId: string, workspaceId: string): Promise<string> {
  const id = newId();
  await db.insert(oauthFlowsTable).values({
    id,
    kind: "nonce",
    platform: null,
    userId,
    workspaceId,
    expiresAt: NONCE_TTL,
  });
  return id;
}

export async function consumeConnectNonce(
  nonce: string,
): Promise<{ userId: string; workspaceId: string } | null> {
  const row = await consume(nonce, "nonce");
  return row ? { userId: row.userId, workspaceId: row.workspaceId } : null;
}

/**
 * OAuth `state` for one platform, valid for 10 minutes. The optional PKCE
 * verifier is stored encrypted (`safeEncrypt`).
 */
export async function createOauthState(
  platform: string,
  userId: string,
  workspaceId: string,
  opts: { codeVerifier?: string } = {},
): Promise<string> {
  const id = newId();
  await db.insert(oauthFlowsTable).values({
    id,
    kind: "state",
    platform,
    userId,
    workspaceId,
    codeVerifier: opts.codeVerifier ? safeEncrypt(opts.codeVerifier) : null,
    expiresAt: STATE_TTL,
  });
  return id;
}

/**
 * Consumes the state. Returns null when it is unknown, expired, already used
 * or issued for another platform (a mismatched state is burned as well).
 */
export async function consumeOauthState(
  state: string,
  platform: string,
): Promise<{ userId: string; workspaceId: string; codeVerifier: string | null } | null> {
  const row = await consume(state, "state");
  if (!row || row.platform !== platform) return null;
  return {
    userId: row.userId,
    workspaceId: row.workspaceId,
    codeVerifier: row.codeVerifier ? safeDecrypt(row.codeVerifier) : null,
  };
}

/** Deletes rows that expired, or were consumed, more than 1 day before `now`. Returns the count. */
export async function deleteStaleOauthFlows(now: Date): Promise<number> {
  const cutoff = new Date(now.getTime() - STALE_AFTER_MS);
  const deleted = await db
    .delete(oauthFlowsTable)
    .where(or(lt(oauthFlowsTable.expiresAt, cutoff), lt(oauthFlowsTable.consumedAt, cutoff)))
    .returning({ id: oauthFlowsTable.id });
  return deleted.length;
}
