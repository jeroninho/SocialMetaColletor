/**
 * Live-Postgres tests for on-use token refresh (spec 5.2 / 5.7).
 *
 * Runs in an isolated, throw-away schema (see `createLiveDb`) and only creates
 * its own unique-suffixed user/workspace rows there. Google is never called:
 * `fetch` is replaced by a mock for every test.
 * Skips automatically when no live DATABASE_URL is configured.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { randomBytes } from "crypto";
import { encryptToken, decryptToken } from "../../../src/utils/crypto.js";
import { bearerForUser } from "../../utils/auth-headers.js";
import { createLiveDb, isLiveDbAvailable, type LiveDbHandle } from "../../utils/live-db.js";

const { dbRef, credsMode } = vi.hoisted(() => ({
  dbRef: { current: null as LiveDbHandle["db"] | null },
  /** `real: true` runs the real getCreds (DB row lookup) instead of the stub. */
  credsMode: { real: false },
}));

vi.mock("@workspace/db", async () => {
  const actual = await vi.importActual<typeof import("@workspace/db")>("@workspace/db");
  return new Proxy(actual, {
    get(target, key, receiver) {
      if (key === "db" && dbRef.current) return dbRef.current;
      return Reflect.get(target, key, receiver);
    },
  });
});

vi.mock("../../../src/services/oauthCredentials.js", async () => {
  const actual = await vi.importActual<typeof import("../../../src/services/oauthCredentials.js")>(
    "../../../src/services/oauthCredentials.js",
  );
  return {
    getCreds: vi.fn(async (...args: Parameters<typeof actual.getCreds>) =>
      credsMode.real
        ? actual.getCreds(...args)
        : { clientId: "test-client-id", clientSecret: "test-client-secret" },
    ),
  };
});

type Lifecycle = typeof import("../../../src/services/tokenLifecycle.js");

const liveAvailable = await isLiveDbAvailable();

const SUFFIX = randomBytes(4).toString("hex");
const USER = `refresh-user-${SUFFIX}`;
const WS = `refresh-ws-${SUFFIX}`;
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

describe.skipIf(!liveAvailable)("token lifecycle — live Postgres", () => {
  let handle: LiveDbHandle;
  let lifecycle: Lifecycle;
  let app: Express;
  let googleCalls: number;

  async function seedToken(platform: string, extra: Record<string, unknown> = {}): Promise<number> {
    const { tokensTable } = await import("@workspace/db");
    const [row] = await handle.db
      .insert(tokensTable)
      .values({
        workspaceId: WS,
        platform,
        accountName: `${platform} account`,
        accessToken: encryptToken("old-access"),
        refreshToken: encryptToken("old-refresh"),
        expiresAt: new Date(Date.now() - 60_000),
        scope: "openid",
        connected: true,
        ...extra,
      })
      .returning({ id: tokensTable.id });
    return row!.id;
  }

  async function readRow(id: number) {
    const { rows } = await handle.pool.query(
      "SELECT access_token, refresh_token, status, status_reason, refresh_failures, last_refreshed_at FROM tokens WHERE id = $1",
      [id],
    );
    return rows[0];
  }

  let googleBodies: URLSearchParams[] = [];

  function stubGoogle(respond: () => Promise<Response> | Response) {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: unknown, init?: RequestInit) => {
        const url = String(input);
        if (url === GOOGLE_TOKEN_URL) {
          googleCalls += 1;
          googleBodies.push(new URLSearchParams(String(init?.body ?? "")));
          return respond();
        }
        throw new Error(`unexpected fetch to ${url}`);
      }),
    );
  }

  beforeAll(async () => {
    process.env["TOKEN_SECRET"] = "0".repeat(64);
    handle = await createLiveDb();
    dbRef.current = handle.db;
    await handle.pool.query(
      "INSERT INTO users (id, email, nome, senha_hash) VALUES ($1, $2, $1, 'x')",
      [USER, `${USER}@example.com`],
    );
    await handle.pool.query("INSERT INTO workspaces (id, name, created_by) VALUES ($1, $1, $2)", [WS, USER]);
    await handle.pool.query(
      "INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'owner')",
      [WS, USER],
    );
    lifecycle = await import("../../../src/services/tokenLifecycle.js");
    const { buildTestApp } = await import("../../utils/test-app.js");
    app = await buildTestApp();
  });

  beforeEach(async () => {
    googleCalls = 0;
    googleBodies = [];
    credsMode.real = false;
    await handle.pool.query("DELETE FROM tokens");
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env["TOKEN_REFRESH_LOCK_TIMEOUT_MS"];
  });

  afterAll(async () => {
    dbRef.current = null;
    await handle?.cleanup();
  });

  it("5 simultaneous getUsableToken on an expired token make exactly 1 call to Google", async () => {
    const id = await seedToken("youtube");
    // Slow Google: the first caller holds the row lock for ~250ms, so the other
    // callers are all queued on FOR UPDATE (or on a pool slot) at the same time.
    let inFlight = 0;
    let maxInFlight = 0;
    stubGoogle(async () => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((r) => setTimeout(r, 250));
      inFlight -= 1;
      return jsonResponse({ access_token: "new-access", expires_in: 3599, scope: "openid" });
    });

    const results = await Promise.all(
      Array.from({ length: 5 }, () => lifecycle.getUsableToken(WS, "youtube")),
    );

    expect(googleCalls).toBe(1);
    expect(maxInFlight).toBe(1);
    for (const r of results) {
      expect(r.kind).toBe("ok");
      if (r.kind === "ok") expect(decryptToken(r.token.accessToken)).toBe("new-access");
    }
    const row = await readRow(id);
    expect(decryptToken(row.access_token)).toBe("new-access");
    // Google omitted refresh_token: the old one is kept (review point 1).
    expect(decryptToken(row.refresh_token)).toBe("old-refresh");
    expect(row.status).toBe("active");
    expect(row.refresh_failures).toBe(0);
    expect(row.last_refreshed_at).not.toBeNull();
  });

  it("invalid_grant persists needs_reconnect/revoked and the next call does not hit the network", async () => {
    const id = await seedToken("youtube");
    stubGoogle(() => jsonResponse({ error: "invalid_grant", error_description: "Token has been expired or revoked." }, 400));

    const first = await lifecycle.getUsableToken(WS, "youtube");
    expect(first).toEqual({ kind: "needs_reconnect", reason: "revoked" });
    expect(googleCalls).toBe(1);

    const row = await readRow(id);
    expect(row.status).toBe("needs_reconnect");
    expect(row.status_reason).toBe("revoked");

    const second = await lifecycle.getUsableToken(WS, "youtube");
    expect(second).toEqual({ kind: "needs_reconnect", reason: "revoked" });
    expect(googleCalls).toBe(1);
  });

  it("a transient error keeps status active and increments refresh_failures", async () => {
    // Still valid for 2 more minutes (inside the 5-minute margin): ok with the current token.
    const id = await seedToken("youtube", { expiresAt: new Date(Date.now() + 2 * 60_000) });
    stubGoogle(() => jsonResponse({ error: "backendError" }, 503));

    const result = await lifecycle.getUsableToken(WS, "youtube");
    expect(googleCalls).toBe(1);
    expect(result.kind).toBe("ok");
    if (result.kind === "ok") expect(decryptToken(result.token.accessToken)).toBe("old-access");

    const row = await readRow(id);
    expect(row.status).toBe("active");
    expect(row.status_reason).toBeNull();
    expect(row.refresh_failures).toBe(1);
  });

  it("a transient error on an already expired token answers needs_reconnect/expired without persisting it", async () => {
    const id = await seedToken("youtube");
    stubGoogle(() => {
      throw new TypeError("fetch failed");
    });

    const result = await lifecycle.getUsableToken(WS, "youtube");
    expect(result).toEqual({ kind: "needs_reconnect", reason: "expired" });

    const row = await readRow(id);
    expect(row.status).toBe("active");
    expect(row.refresh_failures).toBe(1);
  });

  it("an expired tiktok token (no refresher) becomes needs_reconnect/expired", async () => {
    const id = await seedToken("tiktok");
    stubGoogle(() => jsonResponse({}));

    const result = await lifecycle.getUsableToken(WS, "tiktok");
    expect(result).toEqual({ kind: "needs_reconnect", reason: "expired" });
    expect(googleCalls).toBe(0);

    const row = await readRow(id);
    expect(row.status).toBe("needs_reconnect");
    expect(row.status_reason).toBe("expired");
  });

  it("not_connected when the row is missing or disconnected", async () => {
    expect(await lifecycle.getUsableToken(WS, "youtube")).toEqual({ kind: "not_connected" });
    await seedToken("youtube", { connected: false });
    expect(await lifecycle.getUsableToken(WS, "youtube")).toEqual({ kind: "not_connected" });
  });

  it("a YouTube data route answers 409 needs_reconnect with the exact body", async () => {
    await seedToken("youtube", { status: "needs_reconnect", statusReason: "revoked" });
    stubGoogle(() => jsonResponse({}));

    const res = await request(app)
      .get("/api/youtube/channel")
      .set("Authorization", bearerForUser({ sub: USER }))
      .set("X-Workspace-Id", WS);

    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: "needs_reconnect", platform: "youtube", reason: "revoked" });
    expect(googleCalls).toBe(0);
  });

  it("with the REAL getCreds and more callers than pool connections, refreshes once and never deadlocks", async () => {
    // Regression: the lock holder used to read the creds on a second pool
    // connection while every other connection sat blocked on FOR UPDATE.
    credsMode.real = true;
    const { oauthCredentialsTable } = await import("@workspace/db");
    const [cred] = await handle.db
      .insert(oauthCredentialsTable)
      .values({ platform: "youtube", clientId: encryptToken("db-client-id"), clientSecret: encryptToken("db-client-secret") })
      .returning({ id: oauthCredentialsTable.id });
    try {
      const id = await seedToken("youtube");
      stubGoogle(async () => {
        await new Promise((r) => setTimeout(r, 250));
        return jsonResponse({ access_token: "new-access", expires_in: 3599 });
      });

      const poolMax = (handle.pool as unknown as { options: { max: number } }).options.max;
      const callers = poolMax * 2 + 2;
      const results = await Promise.all(
        Array.from({ length: callers }, () => lifecycle.getUsableToken(WS, "youtube")),
      );

      expect(callers).toBeGreaterThan(poolMax);
      expect(googleCalls).toBe(1);
      // The real getCreds read the panel row (decrypted) on the transaction's connection.
      expect(googleBodies[0]!.get("client_id")).toBe("db-client-id");
      expect(googleBodies[0]!.get("client_secret")).toBe("db-client-secret");
      for (const r of results) {
        expect(r.kind).toBe("ok");
        if (r.kind === "ok") expect(decryptToken(r.token.accessToken)).toBe("new-access");
      }
      expect(decryptToken((await readRow(id)).access_token)).toBe("new-access");
    } finally {
      await handle.pool.query("DELETE FROM oauth_credentials WHERE id = $1", [cred!.id]);
    }
  });

  it("backs off after a transient failure: an immediate second call makes no Google request", async () => {
    const id = await seedToken("youtube", { expiresAt: new Date(Date.now() + 2 * 60_000) });
    stubGoogle(() => jsonResponse({ error: "backendError" }, 503));

    expect((await lifecycle.getUsableToken(WS, "youtube")).kind).toBe("ok");
    expect(googleCalls).toBe(1);

    const second = await lifecycle.getUsableToken(WS, "youtube");
    expect(second.kind).toBe("ok");
    if (second.kind === "ok") expect(decryptToken(second.token.accessToken)).toBe("old-access");
    expect(googleCalls).toBe(1);
    const row = await readRow(id);
    expect(row.refresh_failures).toBe(1);
    expect(row.status).toBe("active");
  });

  it("waiters give up after lock_timeout: current token if still valid, needs_reconnect (not persisted) if expired", async () => {
    process.env["TOKEN_REFRESH_LOCK_TIMEOUT_MS"] = "300";
    stubGoogle(() => jsonResponse({ access_token: "never", expires_in: 3599 }));
    const validId = await seedToken("youtube", { expiresAt: new Date(Date.now() + 2 * 60_000) });
    const expiredId = await seedToken("ga4");

    const holder = await handle.pool.connect();
    try {
      await holder.query("BEGIN");
      await holder.query("SELECT id FROM tokens WHERE id = ANY($1) FOR UPDATE", [[validId, expiredId]]);

      const started = Date.now();
      const [valid, expired] = await Promise.all([
        lifecycle.getUsableToken(WS, "youtube"),
        lifecycle.getUsableToken(WS, "ga4"),
      ]);
      expect(Date.now() - started).toBeLessThan(5_000);

      expect(valid.kind).toBe("ok");
      if (valid.kind === "ok") expect(decryptToken(valid.token.accessToken)).toBe("old-access");
      expect(expired).toEqual({ kind: "needs_reconnect", reason: "expired" });
      expect(googleCalls).toBe(0);
    } finally {
      await holder.query("ROLLBACK");
      holder.release();
    }
    const row = await readRow(expiredId);
    expect(row.status).toBe("active");
  });
});
