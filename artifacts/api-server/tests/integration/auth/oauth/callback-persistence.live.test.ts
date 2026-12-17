/**
 * Live-DB twin of `callback-persistence.test.ts`.
 *
 * The mocked-DB version verifies handler logic against an in-memory chain
 * shim. This file promotes the highest-risk OAuth callback path
 * (YouTube) to a real Postgres so we also catch SQL-level regressions:
 *   - the `onConflictDoUpdate` upsert pattern updates the existing row
 *     instead of inserting a duplicate
 *   - column defaults (`connected`, `connected_at`, `created_at`) are applied
 *   - re-running the callback does not produce duplicate rows for the same
 *     (workspace, platform) pair (unique constraint on `tokens.workspace_id, platform`)
 *   - tokens are bound to the workspace the connect nonce was issued for
 *
 * Memberships here are REAL rows (no fake registered): the callback re-checks
 * the role through the real membership implementation.
 *   - the encrypted token round-trips through a TEXT column unchanged
 *
 * Skips automatically when no live DATABASE_URL is configured.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { asMember, bearerForUser } from "../../../utils/auth-headers.js";
import type { Express } from "express";
import { eq } from "drizzle-orm";
import { decryptToken } from "../../../../src/utils/crypto.js";
import { installFetchMock } from "../../../../src/test/fetchMock.js";
import { createLiveDb, isLiveDbAvailable, type LiveDbHandle } from "../../../utils/live-db.js";

// Holder shared with the hoisted vi.mock factory so it can read the live
// drizzle handle once `beforeAll` populates it.
const { dbRef } = vi.hoisted(() => ({
  dbRef: { current: null as LiveDbHandle["db"] | null },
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

const liveAvailable = await isLiveDbAvailable();

/** Seeds users and editor memberships: user-1 owns/edits ws-test-1, ws-A and ws-B. */
async function seedWorkspaces(handle: LiveDbHandle): Promise<void> {
  await handle.pool.query("TRUNCATE TABLE tokens, workspace_members, workspaces, users RESTART IDENTITY CASCADE");
  for (const id of ["user-1", "user-2"]) {
    await handle.pool.query(
      "INSERT INTO users (id, email, nome, senha_hash) VALUES ($1, $2, $3, 'x')",
      [id, `${id}@example.com`, id],
    );
  }
  for (const id of ["ws-test-1", "ws-A", "ws-B"]) {
    await handle.pool.query("INSERT INTO workspaces (id, name, created_by) VALUES ($1, $1, 'user-1')", [id]);
    await handle.pool.query(
      "INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, 'user-1', 'editor')",
      [id],
    );
  }
}

describe.skipIf(!liveAvailable)("YouTube OAuth callback — live Postgres persistence", () => {
  let app: Express;
  let handle: LiveDbHandle;

  beforeAll(async () => {
    process.env["TOKEN_SECRET"] = "0".repeat(64);
    process.env["YOUTUBE_CLIENT_ID"] = "yt-test-client";
    process.env["YOUTUBE_CLIENT_SECRET"] = "yt-test-secret";

    handle = await createLiveDb({ tables: ["tokens"] });
    dbRef.current = handle.db;

    const { buildTestApp } = await import("../../../utils/test-app.js");
    app = await buildTestApp();
  });

  beforeEach(async () => {
    await seedWorkspaces(handle);
  });

  afterAll(async () => {
    dbRef.current = null;
    await handle?.cleanup();
    delete process.env["YOUTUBE_CLIENT_ID"];
    delete process.env["YOUTUBE_CLIENT_SECRET"];
    vi.restoreAllMocks();
  });

  /** Real JWT + real membership (seeded); no fake membership registered. */
  async function liveNonce(workspaceId: string, userId = "user-1"): Promise<string> {
    const res = await request(app)
      .post("/api/auth/connect-nonce")
      .set("Authorization", bearerForUser({ sub: userId }))
      .set("X-Workspace-Id", workspaceId);
    expect(res.status).toBe(200);
    return res.body.nonce as string;
  }

  async function obtainState(platform: string, workspaceId = "ws-test-1"): Promise<string> {
    const res = await request(app).get(`/api/auth/${platform}/connect?nonce=${await liveNonce(workspaceId)}`).redirects(0);
    expect([302, 303]).toContain(res.status);
    const url = new URL(res.headers["location"] as string);
    const state = url.searchParams.get("state");
    expect(state).toBeTruthy();
    return state!;
  }

  function youtubeFetchRoutes(opts: { accessToken: string; refreshToken?: string; expiresIn?: number; channelTitle?: string }) {
    return [
      {
        match: (url: string) => url.includes("oauth2.googleapis.com/token"),
        respond: () => ({
          body: {
            access_token: opts.accessToken,
            refresh_token: opts.refreshToken,
            expires_in: opts.expiresIn ?? 3600,
            scope:
              "https://www.googleapis.com/auth/youtube.readonly https://www.googleapis.com/auth/yt-analytics.readonly",
          },
        }),
      },
      {
        match: (url: string) => url.includes("youtube/v3/channels"),
        respond: () => ({
          body: { items: [{ snippet: { title: opts.channelTitle ?? "Live Channel" } }] },
        }),
      },
    ];
  }

  it("persists a row with column defaults applied and encrypted tokens", async () => {
    const installed = installFetchMock({
      routes: youtubeFetchRoutes({
        accessToken: "yt-live-access",
        refreshToken: "yt-live-refresh",
        channelTitle: "Persisted Channel",
      }),
    });

    const state = await obtainState("youtube");
    const res = await request(app)
      .get(`/api/auth/youtube/callback?code=fake&state=${state}`)
      .redirects(0);
    installed.restore();
    expect([302, 303]).toContain(res.status);

    const { tokensTable } = await import("@workspace/db");
    const rows = await handle.db.select().from(tokensTable).where(eq(tokensTable.platform, "youtube"));
    expect(rows).toHaveLength(1);

    const row = rows[0]!;
    expect(row.platform).toBe("youtube");
    expect(row.accountName).toBe("Persisted Channel");
    expect(row.connected).toBe(true);
    expect(row.scope).toContain("yt-analytics.readonly");

    // DEFAULTS — these come from the live DB, not the route.
    expect(row.connectedAt).toBeInstanceOf(Date);
    expect(row.createdAt).toBeInstanceOf(Date);
    expect(row.updatedAt).toBeInstanceOf(Date);
    expect(row.id).toBeGreaterThan(0);

    // Encryption survives the TEXT column round-trip.
    expect(row.accessToken).not.toBe("yt-live-access");
    expect(decryptToken(row.accessToken)).toBe("yt-live-access");
    expect(row.refreshToken).not.toBeNull();
    expect(decryptToken(row.refreshToken!)).toBe("yt-live-refresh");

    const deltaMs = row.expiresAt!.getTime() - Date.now();
    expect(deltaMs).toBeGreaterThan(3500 * 1000);
    expect(deltaMs).toBeLessThan(3700 * 1000);
  });

  it("onConflictDoUpdate keeps exactly one row when the callback runs twice", async () => {
    const first = installFetchMock({
      routes: youtubeFetchRoutes({ accessToken: "first-access", channelTitle: "First Title" }),
    });
    const state1 = await obtainState("youtube");
    await request(app).get(`/api/auth/youtube/callback?code=x&state=${state1}`).redirects(0);
    first.restore();

    const second = installFetchMock({
      routes: youtubeFetchRoutes({ accessToken: "second-access", channelTitle: "Second Title" }),
    });
    const state2 = await obtainState("youtube");
    await request(app).get(`/api/auth/youtube/callback?code=y&state=${state2}`).redirects(0);
    second.restore();

    const { tokensTable } = await import("@workspace/db");
    const rows = await handle.db.select().from(tokensTable).where(eq(tokensTable.platform, "youtube"));
    expect(rows).toHaveLength(1);
    expect(rows[0]!.accountName).toBe("Second Title");
    expect(decryptToken(rows[0]!.accessToken)).toBe("second-access");
  });

  async function seedDeadToken(platform: string, workspaceId = "ws-test-1"): Promise<void> {
    await handle.pool.query(
      `INSERT INTO tokens (workspace_id, platform, account_name, access_token, connected, status, status_reason, refresh_failures)
       VALUES ($1, $2, 'old', 'old-cipher', true, 'needs_reconnect', 'revoked', 3)`,
      [workspaceId, platform],
    );
  }

  async function healthOf(platform: string, workspaceId = "ws-test-1") {
    const { rows } = await handle.pool.query(
      "SELECT status, status_reason, refresh_failures FROM tokens WHERE workspace_id = $1 AND platform = $2",
      [workspaceId, platform],
    );
    return rows;
  }

  it("a successful OAuth callback heals a needs_reconnect row (status active, reason null, failures 0)", async () => {
    await seedDeadToken("youtube");
    const installed = installFetchMock({ routes: youtubeFetchRoutes({ accessToken: "healed", refreshToken: "r" }) });
    const state = await obtainState("youtube");
    const res = await request(app).get(`/api/auth/youtube/callback?code=c&state=${state}`).redirects(0);
    installed.restore();

    expect(new URL(res.headers["location"] as string).searchParams.get("oauth_status")).toBe("success");
    expect(await healthOf("youtube")).toEqual([{ status: "active", status_reason: null, refresh_failures: 0 }]);
  });

  it("a successful manual connect heals a needs_reconnect row", async () => {
    await seedDeadToken("youtube");
    const installed = installFetchMock({
      routes: [{ match: (url) => url.includes("youtube/v3/channels"), respond: () => ({ body: { items: [{ id: "UC" }] } }) }],
    });
    const res = await request(app)
      .post("/api/auth/youtube/connect")
      .set("Authorization", bearerForUser({ sub: "user-1" }))
      .set("X-Workspace-Id", "ws-test-1")
      .send({ accessToken: "manual-token", accountName: "Manual" });
    installed.restore();

    expect(res.status).toBe(200);
    expect(await healthOf("youtube")).toEqual([{ status: "active", status_reason: null, refresh_failures: 0 }]);
  });

  it("binds the token to the workspace the nonce was issued for", async () => {
    const installed = installFetchMock({ routes: youtubeFetchRoutes({ accessToken: "a", channelTitle: "A Channel" }) });
    const state = await obtainState("youtube", "ws-A");
    await request(app).get(`/api/auth/youtube/callback?code=c&state=${state}`).redirects(0);
    installed.restore();

    const rows = await handle.pool.query("SELECT workspace_id, platform FROM tokens");
    expect(rows.rows).toEqual([{ workspace_id: "ws-A", platform: "youtube" }]);
  });

  it("connecting YouTube in two workspaces yields one row per workspace; reconnecting keeps one row", async () => {
    const connectIn = async (ws: string, title: string) => {
      const installed = installFetchMock({ routes: youtubeFetchRoutes({ accessToken: `t-${title}`, channelTitle: title }) });
      const state = await obtainState("youtube", ws);
      await request(app).get(`/api/auth/youtube/callback?code=c&state=${state}`).redirects(0);
      installed.restore();
    };
    await connectIn("ws-A", "A1");
    await connectIn("ws-B", "B1");
    let rows = await handle.pool.query("SELECT workspace_id, account_name FROM tokens ORDER BY workspace_id");
    expect(rows.rows).toEqual([
      { workspace_id: "ws-A", account_name: "A1" },
      { workspace_id: "ws-B", account_name: "B1" },
    ]);

    await connectIn("ws-A", "A2");
    rows = await handle.pool.query("SELECT workspace_id, account_name FROM tokens ORDER BY workspace_id");
    expect(rows.rows).toEqual([
      { workspace_id: "ws-A", account_name: "A2" },
      { workspace_id: "ws-B", account_name: "B1" },
    ]);
  });

  it("writes nothing when the user is demoted to viewer between connect and callback", async () => {
    const state = await obtainState("youtube", "ws-A");
    await handle.pool.query("UPDATE workspace_members SET role = 'viewer' WHERE workspace_id = 'ws-A' AND user_id = 'user-1'");
    const installed = installFetchMock({ routes: youtubeFetchRoutes({ accessToken: "a" }) });
    const res = await request(app).get(`/api/auth/youtube/callback?code=c&state=${state}`).redirects(0);
    installed.restore();

    expect(new URL(res.headers["location"] as string).searchParams.get("oauth_status")).toBe("error");
    expect(installed.calls).toHaveLength(0); // role check precedes the code exchange
    const countRes = await handle.pool.query<{ count: string }>("SELECT COUNT(*)::text as count FROM tokens");
    expect(countRes.rows[0]!.count).toBe("0");
  });

  it("writes nothing when the member is removed between connect and callback", async () => {
    const state = await obtainState("youtube", "ws-A");
    await handle.pool.query("DELETE FROM workspace_members WHERE workspace_id = 'ws-A' AND user_id = 'user-1'");
    const installed = installFetchMock({ routes: youtubeFetchRoutes({ accessToken: "a" }) });
    const res = await request(app).get(`/api/auth/youtube/callback?code=c&state=${state}`).redirects(0);
    installed.restore();

    const location = new URL(res.headers["location"] as string);
    expect(location.searchParams.get("oauth_status")).toBe("error");
    expect(location.searchParams.get("reason")).toBe("forbidden");
    expect(installed.calls).toHaveLength(0);
    const countRes = await handle.pool.query<{ count: string }>("SELECT COUNT(*)::text as count FROM tokens");
    expect(countRes.rows[0]!.count).toBe("0");
  });

  it("does not write a row when the token-exchange returns non-2xx", async () => {
    const installed = installFetchMock({
      routes: [
        {
          match: (url) => url.includes("oauth2.googleapis.com/token"),
          respond: () => ({ status: 400, body: { error: "invalid_grant" } }),
        },
      ],
    });
    const state = await obtainState("youtube");
    const res = await request(app)
      .get(`/api/auth/youtube/callback?code=bad&state=${state}`)
      .redirects(0);
    installed.restore();

    expect([302, 303]).toContain(res.status);
    expect((res.headers["location"] as string).toLowerCase()).toContain("error");

    const countRes = await handle.pool.query<{ count: string }>("SELECT COUNT(*)::text as count FROM tokens");
    expect(countRes.rows[0]!.count).toBe("0");
  });

  // ─── M-3: a reconnect without refresh_token keeps the stored one ──────────

  async function runYoutubeCallback(opts: { accessToken: string; refreshToken?: string }) {
    const installed = installFetchMock({ routes: youtubeFetchRoutes(opts) });
    const state = await obtainState("youtube");
    const res = await request(app).get(`/api/auth/youtube/callback?code=c&state=${state}`).redirects(0);
    installed.restore();
    expect(new URL(res.headers["location"] as string).searchParams.get("oauth_status")).toBe("success");
  }

  async function storedYoutubeTokens() {
    const { rows } = await handle.pool.query(
      "SELECT access_token, refresh_token FROM tokens WHERE workspace_id = 'ws-test-1' AND platform = 'youtube'",
    );
    return { access: decryptToken(rows[0].access_token), refresh: rows[0].refresh_token ? decryptToken(rows[0].refresh_token) : null };
  }

  it("a reconnect where Google omits refresh_token keeps the stored refresh token", async () => {
    await runYoutubeCallback({ accessToken: "first-access", refreshToken: "first-refresh" });
    await runYoutubeCallback({ accessToken: "second-access" });
    expect(await storedYoutubeTokens()).toEqual({ access: "second-access", refresh: "first-refresh" });
  });

  it("a reconnect that carries a new refresh_token replaces the stored one", async () => {
    await runYoutubeCallback({ accessToken: "first-access", refreshToken: "first-refresh" });
    await runYoutubeCallback({ accessToken: "second-access", refreshToken: "second-refresh" });
    expect(await storedYoutubeTokens()).toEqual({ access: "second-access", refresh: "second-refresh" });
  });

  // ─── I-1: provider calls of the callback are bounded ──────────────────────

  it("a code exchange that never answers ends in a provider_error redirect within the timeout", async () => {
    vi.stubEnv("OAUTH_EXCHANGE_TIMEOUT_MS", "200");
    const installed = installFetchMock({
      routes: [{ match: (url) => url.includes("oauth2.googleapis.com/token"), respond: () => new Promise<never>(() => {}) }],
    });
    try {
      const state = await obtainState("youtube");
      const started = Date.now();
      const res = await request(app).get(`/api/auth/youtube/callback?code=c&state=${state}`).redirects(0);
      const elapsed = Date.now() - started;

      expect([302, 303]).toContain(res.status);
      const location = new URL(res.headers["location"] as string);
      expect(location.searchParams.get("oauth_status")).toBe("error");
      expect(location.searchParams.get("reason")).toBe("provider_error");
      expect(elapsed).toBeLessThan(3_000);
      const countRes = await handle.pool.query<{ count: string }>("SELECT COUNT(*)::text as count FROM tokens");
      expect(countRes.rows[0]!.count).toBe("0");
    } finally {
      installed.restore();
      vi.unstubAllEnvs();
    }
  });

  it("a profile fetch that never answers keeps the default account name and still connects", async () => {
    vi.stubEnv("OAUTH_PROFILE_TIMEOUT_MS", "200");
    const routes = youtubeFetchRoutes({ accessToken: "slow-profile", refreshToken: "r" });
    routes[1] = { match: (url: string) => url.includes("youtube/v3/channels"), respond: () => new Promise<never>(() => {}) };
    const installed = installFetchMock({ routes });
    try {
      const state = await obtainState("youtube");
      const started = Date.now();
      const res = await request(app).get(`/api/auth/youtube/callback?code=c&state=${state}`).redirects(0);
      expect(Date.now() - started).toBeLessThan(3_000);
      expect(new URL(res.headers["location"] as string).searchParams.get("oauth_status")).toBe("success");
      const { rows } = await handle.pool.query("SELECT account_name FROM tokens WHERE platform = 'youtube'");
      expect(rows).toEqual([{ account_name: "YouTube Account" }]);
    } finally {
      installed.restore();
      vi.unstubAllEnvs();
    }
  });
});

describe.skipIf(!liveAvailable)("OAuth disconnect — live Postgres", () => {
  let app: Express;
  let handle: LiveDbHandle;

  beforeAll(async () => {
    process.env["TOKEN_SECRET"] = "0".repeat(64);
    handle = await createLiveDb({ tables: ["tokens"] });
    dbRef.current = handle.db;
    const { buildTestApp } = await import("../../../utils/test-app.js");
    app = await buildTestApp();
  });

  beforeEach(async () => {
    await seedWorkspaces(handle);
  });

  afterAll(async () => {
    dbRef.current = null;
    await handle?.cleanup();
  });

  it("removes only the requested platform's rows and leaves siblings intact", async () => {
    const { tokensTable } = await import("@workspace/db");
    await handle.db.insert(tokensTable).values([
      { workspaceId: "ws-test-1", platform: "youtube", accountName: "YT", accessToken: "ct-yt" },
      { workspaceId: "ws-test-1", platform: "facebook", accountName: "FB", accessToken: "ct-fb" },
      { workspaceId: "ws-test-1", platform: "instagram", accountName: "IG", accessToken: "ct-ig" },
    ]);

    // No ga4 in the workspace: the disconnect revokes at Google (mocked).
    const installed = installFetchMock({
      routes: [{ match: (url) => url.startsWith("https://oauth2.googleapis.com/revoke"), respond: () => ({ body: {} }) }],
    });
    const res = await asMember(app).post("/api/auth/youtube/disconnect").send({});
    installed.restore();
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ success: true, revoked: true });

    const remaining = await handle.db.select().from(tokensTable);
    expect(remaining.map((r) => r.platform).sort()).toEqual(["facebook", "instagram"]);
  });

  it("is a no-op when the platform has no rows", async () => {
    // `instagram` is a valid platform per DisconnectPlatformParams; with no
    // matching row the route still succeeds (delete affects zero rows).
    const res = await asMember(app).post("/api/auth/instagram/disconnect").send({});
    expect(res.status).toBe(200);
    const countRes = await handle.pool.query<{ count: string }>("SELECT COUNT(*)::text as count FROM tokens");
    expect(countRes.rows[0]!.count).toBe("0");
  });
});
