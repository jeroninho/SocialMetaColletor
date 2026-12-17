/**
 * Live-DB twin of `summary.test.ts`.
 *
 * Seeds two workspaces (with real memberships) and workspace-scoped token rows
 * in a real Postgres, so the actual `WHERE workspace_id = ...` queries, the
 * (workspace_id, platform) unique constraint and the isolation between
 * workspaces are exercised. Provider HTTP calls remain mocked via `installFetchMock`.
 *
 * Skips automatically when no live DATABASE_URL is configured.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { installFetchMock } from "../../../src/test/fetchMock.js";
import { encryptToken } from "../../../src/utils/crypto.js";
import { bearerForUser } from "../../utils/auth-headers.js";
import { cacheDelByPattern } from "../../../src/services/RedisClient.js";
import { createLiveDb, isLiveDbAvailable, type LiveDbHandle } from "../../utils/live-db.js";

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

describe.skipIf(!liveAvailable)("GET /api/dashboard/summary — live Postgres, workspace-scoped", () => {
  let app: Express;
  let handle: LiveDbHandle;

  const asUser = (userId: string, workspaceId: string) =>
    request
      .agent(app)
      .set("Authorization", bearerForUser({ sub: userId }))
      .set("X-Workspace-Id", workspaceId);

  async function seedToken(workspaceId: string, platform: string, extra: Record<string, unknown> = {}) {
    const { tokensTable } = await import("@workspace/db");
    await handle.db.insert(tokensTable).values({
      workspaceId,
      platform,
      accountName: `${platform} account of ${workspaceId}`,
      accessToken: encryptToken(`${platform}-live`),
      scope: "openid",
      connected: true,
      ...extra,
    });
  }

  beforeAll(async () => {
    process.env["TOKEN_SECRET"] = "0".repeat(64);
    handle = await createLiveDb({ tables: ["tokens"] });
    dbRef.current = handle.db;
    const { buildTestApp } = await import("../../utils/test-app.js");
    app = await buildTestApp();
  });

  beforeEach(async () => {
    await handle.pool.query("TRUNCATE TABLE workspaces, users CASCADE");
    await cacheDelByPattern("ws:");
    const { usersTable, workspacesTable, workspaceMembersTable } = await import("@workspace/db");
    await handle.db.insert(usersTable).values([
      { id: "ua", email: "ua@example.com", nome: "A", senhaHash: "x" },
      { id: "ub", email: "ub@example.com", nome: "B", senhaHash: "x" },
    ]);
    await handle.db.insert(workspacesTable).values([
      { id: "ws-a", name: "A", createdBy: "ua" },
      { id: "ws-b", name: "B", createdBy: "ub" },
    ]);
    await handle.db.insert(workspaceMembersTable).values([
      { workspaceId: "ws-a", userId: "ua", role: "owner" },
      { workspaceId: "ws-b", userId: "ub", role: "owner" },
    ]);
  });

  afterAll(async () => {
    dbRef.current = null;
    await handle?.cleanup();
    vi.restoreAllMocks();
  });

  it("reports every platform as not connected with metrics null when the workspace has no tokens", async () => {
    const installed = installFetchMock({ routes: [] });
    const res = await asUser("ua", "ws-a").get("/api/dashboard/summary");
    installed.restore();

    expect(res.status).toBe(200);
    expect(res.body.totalPlatforms).toBe(5);
    expect(res.body.connectedPlatforms).toBe(0);
    expect(res.body.platformBreakdown).toHaveLength(5);
    for (const p of res.body.platformBreakdown) {
      expect(p.connected).toBe(false);
      expect(p.analyticsAvailable).toBe(false);
      expect(p.metrics).toBeNull();
    }
  });

  it("flips a platform to connected:true once a token row exists in the workspace", async () => {
    await seedToken("ws-a", "youtube");

    const installed = installFetchMock({
      routes: [{ match: () => true, respond: () => ({ status: 500, body: { error: "boom" } }) }],
    });
    const res = await asUser("ua", "ws-a").get("/api/dashboard/summary");
    installed.restore();

    expect(res.status).toBe(200);
    expect(res.body.connectedPlatforms).toBe(1);
    const yt = res.body.platformBreakdown.find((p: { platform: string }) => p.platform === "youtube");
    expect(yt.connected).toBe(true);
    // Provider call failed: analytics unavailable, no invented metrics, still connected.
    expect(yt.analyticsAvailable).toBe(false);
    expect(yt.metrics).toBeNull();
  });

  it("does not leak another workspace's tokens", async () => {
    await seedToken("ws-b", "youtube");
    await seedToken("ws-b", "facebook");

    const installed = installFetchMock({ routes: [{ match: () => true, respond: () => ({ status: 500, body: {} }) }] });
    const a = await asUser("ua", "ws-a").get("/api/dashboard/summary");
    const b = await asUser("ub", "ws-b").get("/api/dashboard/summary");
    installed.restore();

    expect(a.body.connectedPlatforms).toBe(0);
    expect(b.body.connectedPlatforms).toBe(2);
  });

  it("platform routes answer 404 not_connected for a workspace whose token lives in another workspace", async () => {
    await seedToken("ws-b", "youtube");
    const res = await asUser("ua", "ws-a").get("/api/youtube/channel");
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "not_connected", platform: "youtube" });
  });

  it("refreshes an expired YouTube token before the provider call (single read point, spec 5.2)", async () => {
    const prevId = process.env["YOUTUBE_CLIENT_ID"];
    const prevSecret = process.env["YOUTUBE_CLIENT_SECRET"];
    process.env["YOUTUBE_CLIENT_ID"] = "dash-test-client";
    process.env["YOUTUBE_CLIENT_SECRET"] = "dash-test-secret";
    try {
      await seedToken("ws-a", "youtube", {
        refreshToken: encryptToken("dash-refresh"),
        expiresAt: new Date(Date.now() - 60_000),
      });
      const installed = installFetchMock({
        routes: [
          {
            match: (url) => url === "https://oauth2.googleapis.com/token",
            respond: () => ({ body: { access_token: "dash-new-access", expires_in: 3599 } }),
          },
          { match: () => true, respond: () => ({ status: 500, body: {} }) },
        ],
      });
      const res = await asUser("ua", "ws-a").get("/api/dashboard/summary");
      installed.restore();

      expect(res.status).toBe(200);
      const tokenCall = installed.calls.findIndex((c) => c.url === "https://oauth2.googleapis.com/token");
      const providerCalls = installed.calls
        .map((c, i) => ({ ...c, i }))
        .filter((c) => c.url.includes("googleapis.com/youtube") || c.url.includes("youtubeanalytics"));
      expect(tokenCall).toBe(0);
      expect(providerCalls.length).toBeGreaterThan(0);
      for (const c of providerCalls) {
        expect(c.i).toBeGreaterThan(tokenCall);
        const auth = (c.init?.headers as Record<string, string> | undefined)?.["Authorization"];
        expect(auth).toBe("Bearer dash-new-access");
      }
      const yt = res.body.platformBreakdown.find((p: { platform: string }) => p.platform === "youtube");
      expect(yt.connected).toBe(true);
      expect(yt.needsReconnect).toBe(false);
    } finally {
      if (prevId === undefined) delete process.env["YOUTUBE_CLIENT_ID"];
      else process.env["YOUTUBE_CLIENT_ID"] = prevId;
      if (prevSecret === undefined) delete process.env["YOUTUBE_CLIENT_SECRET"];
      else process.env["YOUTUBE_CLIENT_SECRET"] = prevSecret;
    }
  });

  it("a needs_reconnect token makes no provider call and is reported as connected + needsReconnect", async () => {
    await seedToken("ws-a", "youtube", { status: "needs_reconnect", statusReason: "revoked" });
    const installed = installFetchMock({ routes: [{ match: () => true, respond: () => ({ status: 500, body: {} }) }] });
    const res = await asUser("ua", "ws-a").get("/api/dashboard/summary");
    installed.restore();

    expect(res.status).toBe(200);
    expect(installed.calls).toHaveLength(0);
    const yt = res.body.platformBreakdown.find((p: { platform: string }) => p.platform === "youtube");
    expect(yt).toEqual({ platform: "youtube", connected: true, analyticsAvailable: false, metrics: null, needsReconnect: true });
    expect(res.body.connectedPlatforms).toBe(1);
  });

  it("enforces a unique constraint on (workspace_id, platform) but allows the same platform in two workspaces", async () => {
    await seedToken("ws-a", "youtube");
    await seedToken("ws-b", "youtube");
    await expect(seedToken("ws-a", "youtube")).rejects.toThrow();
  });

  it("respects the `connected` boolean: rows with connected=false do not count", async () => {
    await seedToken("ws-a", "facebook", { connected: false });

    const installed = installFetchMock({ routes: [] });
    const res = await asUser("ua", "ws-a").get("/api/dashboard/summary");
    installed.restore();

    expect(res.status).toBe(200);
    expect(res.body.connectedPlatforms).toBe(0);
    const fb = res.body.platformBreakdown.find((p: { platform: string }) => p.platform === "facebook");
    expect(fb.connected).toBe(false);
  });

  it("disconnect deletes only the caller workspace's token", async () => {
    await seedToken("ws-a", "youtube");
    await seedToken("ws-b", "youtube");

    const installed = installFetchMock({
      routes: [{ match: (url) => url.startsWith("https://oauth2.googleapis.com/revoke"), respond: () => ({ body: {} }) }],
    });
    const res = await asUser("ua", "ws-a").post("/api/auth/youtube/disconnect");
    installed.restore();
    expect(res.status).toBe(200);

    const { rows } = await handle.pool.query<{ workspace_id: string }>("SELECT workspace_id FROM tokens");
    expect(rows.map((r) => r.workspace_id)).toEqual(["ws-b"]);
  });

  it("recent-metadata returns only the workspace's own rows", async () => {
    const { metadataTable } = await import("@workspace/db");
    await handle.db.insert(metadataTable).values([
      { workspaceId: "ws-a", platform: "youtube", contentType: "video", contentId: "a1", title: "A video" },
      { workspaceId: "ws-b", platform: "youtube", contentType: "video", contentId: "b1", title: "B video" },
    ]);

    const res = await asUser("ua", "ws-a").get("/api/dashboard/recent-metadata");
    expect(res.status).toBe(200);
    expect(res.body.items.map((i: { contentId: string }) => i.contentId)).toEqual(["a1"]);
  });
});
