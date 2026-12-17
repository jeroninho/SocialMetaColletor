/**
 * Live-Postgres tests for the scheduled token sweep (spec 5.3).
 * Isolated throw-away schema, own unique-suffixed rows only, Google mocked.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomBytes } from "crypto";
import type pg from "pg";
import { encryptToken } from "../../../src/utils/crypto.js";
import { createLiveDb, isLiveDbAvailable, type LiveDbHandle } from "../../utils/live-db.js";

const { dbRef } = vi.hoisted(() => ({ dbRef: { current: null as LiveDbHandle["db"] | null } }));

vi.mock("@workspace/db", async () => {
  const actual = await vi.importActual<typeof import("@workspace/db")>("@workspace/db");
  return new Proxy(actual, {
    get(target, key, receiver) {
      if (key === "db" && dbRef.current) return dbRef.current;
      return Reflect.get(target, key, receiver);
    },
  });
});

vi.mock("../../../src/services/oauthCredentials.js", () => ({
  getCreds: vi.fn(async () => ({ clientId: "test-client-id", clientSecret: "test-client-secret" })),
}));

const liveAvailable = await isLiveDbAvailable();

const SUFFIX = randomBytes(4).toString("hex");
const USER = `sweep-user-${SUFFIX}`;
const WS_A = `sweep-ws-a-${SUFFIX}`;
const WS_B = `sweep-ws-b-${SUFFIX}`;
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const MIN = 60_000;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

describe.skipIf(!liveAvailable)("token sweep — live Postgres", () => {
  let handle: LiveDbHandle;
  let sweep: typeof import("../../../src/services/tokenSweep.js");
  let googleCalls: number;

  async function seedToken(workspaceId: string, platform: string, extra: Record<string, unknown> = {}) {
    const { tokensTable } = await import("@workspace/db");
    const [row] = await handle.db
      .insert(tokensTable)
      .values({
        workspaceId,
        platform,
        accountName: `${platform} account`,
        accessToken: encryptToken("old-access"),
        refreshToken: encryptToken("old-refresh"),
        expiresAt: new Date(Date.now() + 10 * MIN),
        scope: "openid",
        connected: true,
        ...extra,
      })
      .returning({ id: tokensTable.id });
    return row!.id;
  }

  async function readRow(id: number) {
    const { rows } = await handle.pool.query(
      "SELECT status, refresh_failures, last_refreshed_at FROM tokens WHERE id = $1",
      [id],
    );
    return rows[0];
  }

  function stubGoogle(respond: (refreshToken: string) => Response | Promise<Response>) {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: unknown, init?: RequestInit) => {
        if (String(input) !== GOOGLE_TOKEN_URL) throw new Error(`unexpected fetch to ${String(input)}`);
        googleCalls += 1;
        return respond(new URLSearchParams(String(init?.body ?? "")).get("refresh_token") ?? "");
      }),
    );
  }

  const okGoogle = () => jsonResponse({ access_token: "new-access", expires_in: 3599, scope: "openid" });

  beforeAll(async () => {
    process.env["TOKEN_SECRET"] = "0".repeat(64);
    handle = await createLiveDb();
    dbRef.current = handle.db;
    await handle.pool.query(
      "INSERT INTO users (id, email, nome, senha_hash) VALUES ($1, $2, $1, 'x')",
      [USER, `${USER}@example.com`],
    );
    for (const ws of [WS_A, WS_B]) {
      await handle.pool.query("INSERT INTO workspaces (id, name, created_by) VALUES ($1, $1, $2)", [ws, USER]);
    }
    sweep = await import("../../../src/services/tokenSweep.js");
  });

  beforeEach(async () => {
    googleCalls = 0;
    await handle.pool.query("DELETE FROM tokens");
    await handle.pool.query("DELETE FROM oauth_flows");
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  afterAll(async () => {
    dbRef.current = null;
    await handle?.cleanup();
  });

  it("refreshes only tokens inside the window (10 min yes, 2 h no)", async () => {
    const soon = await seedToken(WS_A, "youtube", { expiresAt: new Date(Date.now() + 10 * MIN) });
    const later = await seedToken(WS_B, "youtube", { expiresAt: new Date(Date.now() + 120 * MIN) });
    stubGoogle(okGoogle);

    const result = await sweep.runTokenSweep();

    expect(result).toMatchObject({ ran: true, refreshed: 1, failed: 0, markedReconnect: 0 });
    expect(googleCalls).toBe(1);
    expect((await readRow(soon)).last_refreshed_at).not.toBeNull();
    expect((await readRow(later)).last_refreshed_at).toBeNull();
  });

  it("ignores needs_reconnect tokens and tokens without refresh_token", async () => {
    await seedToken(WS_A, "youtube", { status: "needs_reconnect", statusReason: "revoked" });
    await seedToken(WS_A, "ga4", { refreshToken: null });
    stubGoogle(okGoogle);

    const result = await sweep.runTokenSweep();

    expect(result).toMatchObject({ ran: true, refreshed: 0, failed: 0, markedReconnect: 0 });
    expect(googleCalls).toBe(0);
  });

  it("Google down for one token keeps it active with refresh_failures=1 and the other is refreshed", async () => {
    const bad = await seedToken(WS_A, "youtube", { refreshToken: encryptToken("bad-refresh") });
    const good = await seedToken(WS_B, "youtube", { refreshToken: encryptToken("good-refresh") });
    stubGoogle((rt) => (rt === "bad-refresh" ? jsonResponse({ error: "backendError" }, 503) : okGoogle()));

    const result = await sweep.runTokenSweep();

    expect(result).toMatchObject({ ran: true, refreshed: 1, failed: 1, markedReconnect: 0 });
    const badRow = await readRow(bad);
    expect(badRow.status).toBe("active");
    expect(badRow.refresh_failures).toBe(1);
    const goodRow = await readRow(good);
    expect(goodRow.last_refreshed_at).not.toBeNull();
    expect(goodRow.refresh_failures).toBe(0);
  });

  it("counts permanent refusals as markedReconnect and skips tokens in backoff", async () => {
    const dead = await seedToken(WS_A, "youtube");
    await seedToken(WS_B, "youtube", { refreshFailures: 3, updatedAt: new Date() });
    stubGoogle(() => jsonResponse({ error: "invalid_grant" }, 400));

    const result = await sweep.runTokenSweep();

    expect(result).toMatchObject({ ran: true, refreshed: 0, failed: 0, markedReconnect: 1 });
    expect(googleCalls).toBe(1);
    expect((await readRow(dead)).status).toBe("needs_reconnect");
  });

  it("tokens in backoff never starve healthy ones: more backoff rows than the batch size, one healthy token", async () => {
    // Backoff rows expire sooner, so they sort first by expires_at and would fill the whole batch.
    const wsIds: string[] = [];
    for (let i = 0; i < 4; i++) {
      const ws = `sweep-ws-bo${i}-${SUFFIX}`;
      wsIds.push(ws);
      await handle.pool.query("INSERT INTO workspaces (id, name, created_by) VALUES ($1, $1, $2)", [ws, USER]);
      await seedToken(ws, "youtube", {
        expiresAt: new Date(Date.now() + 2 * MIN),
        refreshFailures: 3,
        updatedAt: new Date(),
      });
    }
    const healthy = await seedToken(WS_A, "youtube", { expiresAt: new Date(Date.now() + 10 * MIN) });
    stubGoogle(okGoogle);

    const result = await sweep.runTokenSweep(new Date(), { batchSize: 3 });

    expect(result).toMatchObject({ ran: true, refreshed: 1, failed: 0, markedReconnect: 0 });
    expect(googleCalls).toBe(1);
    expect((await readRow(healthy)).last_refreshed_at).not.toBeNull();
    await handle.pool.query("DELETE FROM workspaces WHERE id = ANY($1)", [wsIds]);
  });

  it("the SQL backoff predicate agrees with inBackoff at the window boundaries", async () => {
    const lifecycle = await import("../../../src/services/tokenLifecycle.js");
    const { tokensTable } = await import("@workspace/db");
    const { eq } = await import("drizzle-orm");
    const now = new Date("2030-01-01T12:00:00.000Z");
    const cases: Array<{ failures: number; offsetMs: number }> = [];
    for (const failures of [0, 1, 2, 6, 7, 500]) {
      const window = lifecycle.transientBackoffMs(failures);
      for (const delta of [-1, 0, 1]) cases.push({ failures, offsetMs: window + delta });
    }
    cases.push({ failures: 1, offsetMs: 0 });
    const id = await seedToken(WS_A, "youtube");
    for (const c of cases) {
      const updatedAt = new Date(now.getTime() - c.offsetMs);
      await handle.db.update(tokensTable).set({ refreshFailures: c.failures, updatedAt }).where(eq(tokensTable.id, id));
      const [row] = await handle.db.select().from(tokensTable).where(eq(tokensTable.id, id));
      const [{ inB }] = await handle.db
        .select({ inB: lifecycle.inBackoffSql(now) })
        .from(tokensTable)
        .where(eq(tokensTable.id, id));
      expect(inB, JSON.stringify(c)).toBe(lifecycle.inBackoff(row!, now));
    }
  }, 60_000);

  it("returns ran:false and does not touch the network when another connection holds the lock", async () => {
    await seedToken(WS_A, "youtube");
    stubGoogle(okGoogle);
    const other: pg.PoolClient = await handle.pool.connect();
    try {
      await other.query("BEGIN");
      await other.query("SELECT pg_advisory_xact_lock($1)", [sweep.TOKEN_SWEEP_LOCK_ID]);

      const result = await sweep.runTokenSweep();

      expect(result).toEqual({ ran: false, refreshed: 0, failed: 0, markedReconnect: 0, flowsDeleted: 0 });
      expect(googleCalls).toBe(0);
    } finally {
      await other.query("ROLLBACK");
      other.release();
    }
    const again = await sweep.runTokenSweep();
    expect(again.ran).toBe(true);
  });

  it("deletes old oauth_flows rows", async () => {
    await handle.pool.query(
      `INSERT INTO oauth_flows (id, kind, user_id, workspace_id, expires_at)
       VALUES ('old-${SUFFIX}', 'nonce', $1, $2, now() - interval '3 days'),
              ('new-${SUFFIX}', 'nonce', $1, $2, now() + interval '5 minutes')`,
      [USER, WS_A],
    );

    const result = await sweep.runTokenSweep();

    expect(result.flowsDeleted).toBe(1);
    const { rows } = await handle.pool.query("SELECT id FROM oauth_flows");
    expect(rows.map((r) => r.id)).toEqual([`new-${SUFFIX}`]);
  });
});
