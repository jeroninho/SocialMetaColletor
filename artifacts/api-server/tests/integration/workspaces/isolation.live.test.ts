/**
 * Cross-workspace isolation against a real Postgres.
 *
 * Two workspaces (A, B) with distinct owners, tokens, metadata, alert, schedule
 * and fetch_history rows carrying unique values ("A-only"/"B-only"). Every data
 * GET mounted on the router is hit as A's owner: no body may contain "B-only",
 * and selecting B via X-Workspace-Id must yield 404 workspace_not_found.
 * Uses the REAL membership implementation.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { installFetchMock } from "../../../src/test/fetchMock.js";
import { decryptToken, encryptToken } from "../../../src/utils/crypto.js";
import { YouTubeProvider } from "../../../src/services/YouTubeProvider.js";
import { MetaProvider } from "../../../src/services/MetaProvider.js";
import { TikTokProvider } from "../../../src/services/TikTokProvider.js";
import { TwitterProvider } from "../../../src/services/TwitterProvider.js";
import { cacheDelByPattern } from "../../../src/services/RedisClient.js";
import { bearerForUser } from "../../utils/auth-headers.js";
import { listMountedRoutes } from "../../utils/route-inventory.js";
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

/** Every workspace-scoped data GET. A new one must be added here (or to EXCLUDED). */
const EXPECTED_DATA_GETS = [
  "/alerts/history",
  "/alerts/rules",
  "/auth/status",
  "/comparator",
  "/dashboard/engagement-trends",
  "/dashboard/recent-metadata",
  "/dashboard/summary",
  "/facebook/analytics",
  "/facebook/page",
  "/facebook/posts",
  "/fetch-metadata/history",
  "/instagram/analytics",
  "/instagram/media",
  "/instagram/profile",
  "/scheduler/schedules",
  "/tiktok/analytics",
  "/tiktok/profile",
  "/tiktok/videos",
  "/twitter/analytics",
  "/twitter/profile",
  "/twitter/tweets",
  "/youtube/analytics",
  "/youtube/channel",
  "/youtube/videos",
  "/youtube/videos/:videoId",
];

/** GETs that are intentionally not workspace data. */
const EXCLUDED: RegExp[] = [
  /^\/healthz$/,
  /^\/health\/cache$/,
  /^\/auth\/config$/,
  /^\/auth\/google\/config$/,
  /^\/auth\/me$/, // user-level, not workspace-level
  /^\/auth\/[^/]+\/(connect|callback)$/, // OAuth redirect flow, workspace bound via signed state
  /^\/webhooks(\/|$)/,
  /^\/workspaces(\/|$)/,
  /^\/invites(\/|$)/,
  /^\/oauth-credentials(\/|$)/,
];

/** Workspace-scoped mutating routes ("METHOD path"). A new one must be classified here (or in EXCLUDED_MUTATIONS). */
const EXPECTED_DATA_MUTATIONS = [
  "DELETE /alerts/rules/:id",
  "DELETE /scheduler/schedules/:id",
  "PATCH /alerts/rules/:id/toggle",
  "PATCH /scheduler/schedules/:id/toggle",
  "POST /alerts/rules",
  "POST /alerts/test",
  "POST /auth/:platform/disconnect",
  "POST /auth/connect-nonce",
  "POST /auth/facebook/connect",
  "POST /auth/instagram/connect",
  "POST /auth/youtube/connect",
  "POST /fetch-metadata",
  "POST /metadata/sync",
  "POST /scheduler/schedules",
];

/** Mutations that are not workspace data (auth, webhooks, workspace/invite admin, global credentials). */
const EXCLUDED_MUTATIONS: RegExp[] = [
  /^POST \/auth\/(register|login|google)$/,
  /^POST \/webhooks(\/|$)/,
  /^[A-Z]+ \/workspaces(\/|$)/,
  /^[A-Z]+ \/invites(\/|$)/,
  /^[A-Z]+ \/oauth-credentials(\/|$)/,
];

const QUERY: Record<string, string> = {
  "/comparator": "?platforms=youtube,instagram",
};

const PLATFORMS = ["youtube", "instagram", "facebook", "tiktok", "twitter"];
const SCOPE = "openid yt-analytics tweet.read video.list";

const concrete = (p: string) => p.replace(/:[A-Za-z]+/g, "x") + (QUERY[p] ?? "");

/**
 * Provider calls are stubbed at the class level (no HTTP) and answer per the
 * workspace owning the decrypted access token: text fields carry "A-only"/"B-only",
 * numeric metrics carry 9100001 (A) / 8200002 (B), so any cross-workspace leak
 * through a success path or a cache entry shows up in the body.
 */
const tagOf = (enc: string): "A-only" | "B-only" => (decryptToken(enc).startsWith("A-only") ? "A-only" : "B-only");
const numOf = (enc: string) => (tagOf(enc) === "A-only" ? 9100001 : 8200002);
const NOW = "2026-01-01T00:00:00.000Z";

function normalized(platform: string, enc: string) {
  const n = numOf(enc);
  return {
    platform, followers: n + 1, totalViews: n, engagementRate: 5, reach: 10, impressions: 10,
    ctr: 1, watchTimeMinutes: 1, postsCount: 3, periodDays: 28, lastUpdated: NOW,
  };
}

function installProviderStubs() {
  const yt = YouTubeProvider.prototype;
  vi.spyOn(yt, "getChannelStats").mockImplementation(async (enc) => ({
    channelId: tagOf(enc), title: tagOf(enc), subscribers: numOf(enc), totalViews: numOf(enc), videoCount: 3, fetchedAt: NOW,
  }));
  vi.spyOn(yt, "getChannelAnalytics").mockImplementation(async (enc) => ({
    available: true, periodDays: 28, views: numOf(enc), watchTimeMinutes: 1, averageViewDuration: 1, likes: 1,
    dislikes: 0, comments: 1, shares: 1, subscribersGained: 1, subscribersLost: 0, thumbnailImpressions: 1, thumbnailCtr: 0.1,
  }));
  vi.spyOn(yt, "getNormalizedMetrics").mockImplementation(async (enc) => normalized("youtube", enc));
  vi.spyOn(yt, "getRecentEngagement").mockImplementation(async (enc) => ({
    videos: [{ videoId: "x", title: tagOf(enc), views: numOf(enc), likes: 1, comments: 1, publishedAt: NOW }],
    totalEngagement: 2, averageEngagementRate: 1,
  }));

  const meta = MetaProvider.prototype;
  vi.spyOn(meta, "getInstagramNormalizedMetrics").mockImplementation(async (enc) => normalized("instagram", enc));
  vi.spyOn(meta, "getFacebookNormalizedMetrics").mockImplementation(async (enc) => normalized("facebook", enc));
  vi.spyOn(meta, "getInstagramProfileBasics").mockImplementation(async (enc) => ({ followers: numOf(enc), mediaCount: 3 }));
  const posts = (platform: "facebook" | "instagram") => async (enc: string) => ({
    posts: [{ postId: "x", platform, caption: tagOf(enc), likes: 1, comments: 1, shares: 1, reach: 1, publishedAt: NOW }],
    totalEngagement: 2, averageEngagementRate: 1,
  });
  vi.spyOn(meta, "getInstagramRecentEngagement").mockImplementation(posts("instagram"));
  vi.spyOn(meta, "getFacebookRecentEngagement").mockImplementation(posts("facebook"));

  const tt = TikTokProvider.prototype;
  vi.spyOn(tt, "getNormalizedMetrics").mockImplementation(async (enc) => normalized("tiktok", enc));
  vi.spyOn(tt, "getUserInfo").mockImplementation(async (enc) => ({
    openId: tagOf(enc), username: tagOf(enc), displayName: tagOf(enc), followerCount: numOf(enc), followingCount: 1, likesCount: 1, videoCount: 1,
  }));
  vi.spyOn(tt, "getRecentVideos").mockImplementation(async (enc) => [
    { id: "x", title: tagOf(enc), viewCount: numOf(enc), likeCount: 1, commentCount: 1, shareCount: 1, createTime: NOW },
  ]);

  const tw = TwitterProvider.prototype;
  vi.spyOn(tw, "getNormalizedMetrics").mockImplementation(async (enc) => normalized("twitter", enc));
  vi.spyOn(tw, "getUserInfo").mockImplementation(async (enc) => ({
    id: "x", username: tagOf(enc), name: tagOf(enc), followersCount: numOf(enc), followingCount: 1, tweetCount: 1, listedCount: 1,
  }));
  vi.spyOn(tw, "getRecentTweets").mockImplementation(async (enc) => [
    { id: "x", text: tagOf(enc), createdAt: NOW, impressionCount: 1, likeCount: 1, retweetCount: 1, replyCount: 1, quoteCount: 1, bookmarkCount: 1 },
  ]);
}

describe.skipIf(!liveAvailable)("cross-workspace isolation — live Postgres", () => {
  let app: Express;
  let handle: LiveDbHandle;
  let routerRef: unknown;
  let ruleBId: number;

  const asA = (ws = "ws-a") =>
    request.agent(app).set("Authorization", bearerForUser({ sub: "ua" })).set("X-Workspace-Id", ws);
  const asB = (ws = "ws-b") =>
    request.agent(app).set("Authorization", bearerForUser({ sub: "ub" })).set("X-Workspace-Id", ws);

  beforeAll(async () => {
    process.env["TOKEN_SECRET"] = "0".repeat(64);
    handle = await createLiveDb({ tables: ["tokens"] });
    dbRef.current = handle.db;
    const { buildTestApp } = await import("../../utils/test-app.js");
    app = await buildTestApp();
    routerRef = (await import("../../../src/routes/index.js")).default;
  });

  beforeEach(async () => {
    // integration-setup restores all mocks after each test, so re-install per test.
    installProviderStubs();
    await handle.pool.query("TRUNCATE TABLE workspaces, users CASCADE");
    await cacheDelByPattern("ws:");
    const s = await import("@workspace/db");
    const db = handle.db;
    await db.insert(s.usersTable).values([
      { id: "ua", email: "ua@example.com", nome: "A", senhaHash: "x" },
      { id: "ub", email: "ub@example.com", nome: "B", senhaHash: "x" },
    ]);
    await db.insert(s.workspacesTable).values([
      { id: "ws-a", name: "A", createdBy: "ua" },
      { id: "ws-b", name: "B", createdBy: "ub" },
    ]);
    await db.insert(s.workspaceMembersTable).values([
      { workspaceId: "ws-a", userId: "ua", role: "owner" },
      { workspaceId: "ws-b", userId: "ub", role: "owner" },
    ]);

    for (const [ws, tag, owner, base] of [
      ["ws-a", "A-only", "ua", 1000],
      ["ws-b", "B-only", "ub", 7],
    ] as const) {
      for (const platform of PLATFORMS) {
        await db.insert(s.tokensTable).values({
          workspaceId: ws,
          platform,
          accountName: `${tag} ${platform}`,
          accessToken: encryptToken(`${tag}-${platform}-token`),
          scope: SCOPE,
          connected: true,
        });
      }
      await db.insert(s.metadataTable).values(
        [1, 2, 3].map((n) => ({
          workspaceId: ws,
          platform: "youtube",
          contentType: "video",
          contentId: `${tag}-${n}`,
          title: tag,
          views: base * n,
          likes: base * n,
        })),
      );
      const [rule] = await db
        .insert(s.alertRulesTable)
        .values({
          workspaceId: ws,
          createdBy: owner,
          name: tag,
          platform: "youtube",
          metric: "views",
          condition: "above",
          threshold: 10,
          channel: "email",
          email: `${tag}@example.com`,
        })
        .returning();
      await db.insert(s.alertHistoryTable).values({
        workspaceId: ws,
        ruleId: rule!.id,
        ruleName: tag,
        platform: "youtube",
        metric: "views",
        currentValue: 11,
        threshold: 10,
        channel: "email",
      });
      if (ws === "ws-b") ruleBId = rule!.id;
      await db.insert(s.syncSchedulesTable).values({
        workspaceId: ws,
        createdBy: owner,
        platforms: JSON.stringify([`${tag}-platform`]),
        intervalMinutes: 60,
      });
      await db.insert(s.fetchHistoryTable).values({
        workspaceId: ws,
        createdBy: owner,
        platform: "youtube",
        url: `https://example.com/${tag}`,
        title: tag,
        author: tag,
      });
    }
  });

  afterAll(async () => {
    dbRef.current = null;
    await handle?.cleanup();
    vi.restoreAllMocks();
  });

  describe("route inventory", () => {
    it("finds the mounted routes (non-vacuous) and every data GET is classified", () => {
      const routes = listMountedRoutes(routerRef);
      expect(routes.length).toBeGreaterThan(30);
      expect(routes).toContainEqual({ method: "GET", path: "/alerts/rules" });
      expect(routes).toContainEqual({ method: "DELETE", path: "/alerts/rules/:id" });

      const gets = routes.filter((r) => r.method === "GET").map((r) => r.path);
      const data = [...new Set(gets.filter((p) => !EXCLUDED.some((re) => re.test(p))))].sort();
      // Fails when a new GET appears that is neither excluded nor in the expected list.
      expect(data).toEqual([...EXPECTED_DATA_GETS].sort());

      const muts = routes
        .filter((r) => r.method !== "GET")
        .map((r) => `${r.method} ${r.path}`)
        .filter((k) => !EXCLUDED_MUTATIONS.some((re) => re.test(k)));
      expect([...new Set(muts)].sort()).toEqual([...EXPECTED_DATA_MUTATIONS].sort());
    });
  });

  describe("data GET routes", () => {
    it("never exposes B-only data to A's owner, and rejects X-Workspace-Id: B with 404", async () => {
      const installed = installFetchMock({
        routes: [{ match: () => true, respond: () => ({ status: 500, body: { error: "boom" } }) }],
      });
      try {
        for (const path of EXPECTED_DATA_GETS) {
          const url = `/api${concrete(path)}`;
          const own = await asA().get(url);
          expect(JSON.stringify(own.body) + own.text, `${path} leaked B data`).not.toContain("B-only");
          expect(own.body?.error, `${path} own workspace`).not.toBe("workspace_not_found");

          const cross = await asA("ws-b").get(url);
          expect(cross.status, `${path} cross-workspace`).toBe(404);
          expect(cross.body.error, `${path} cross-workspace`).toBe("workspace_not_found");
        }
      } finally {
        installed.restore();
      }
    }, 120_000);

    it("sanity: A's own routes return A-only data (DB and provider success paths)", async () => {
      const rules = await asA().get("/api/alerts/rules");
      expect(rules.body.items.map((r: { name: string }) => r.name)).toEqual(["A-only"]);
      const hist = await asA().get("/api/fetch-metadata/history");
      expect(JSON.stringify(hist.body)).toContain("A-only");
      const sched = await asA().get("/api/scheduler/schedules");
      expect(JSON.stringify(sched.body)).toContain("A-only-platform");
      const recent = await asA().get("/api/dashboard/recent-metadata");
      expect(JSON.stringify(recent.body)).toContain("A-only");
      for (const p of [
        "/youtube/channel", "/youtube/videos", "/instagram/media", "/facebook/posts",
        "/tiktok/profile", "/tiktok/videos", "/twitter/profile", "/twitter/tweets",
      ]) {
        const r = await asA().get(`/api${p}`);
        expect(r.status, p + JSON.stringify(r.body)).toBe(200);
        expect(JSON.stringify(r.body), p).toContain("A-only");
      }
    }, 120_000);
  });

  describe("cache", () => {
    const CACHED = [
      "/youtube/analytics", "/instagram/analytics", "/facebook/analytics",
      "/tiktok/analytics", "/twitter/analytics", "/dashboard/summary",
    ];

    it("warm as A, read as B: B sees only its own data and never a cache HIT from A (provider-backed routes)", async () => {
      for (const path of CACHED) {
        const a = await asA().get(`/api${path}`);
        expect(a.status, `${path} as A`).toBe(200);
        expect(a.headers["x-cache"], `${path} A warm`).toBe("MISS");
        const aText = JSON.stringify(a.body);
        expect(aText, `${path} A has its marker`).toContain("9100001");
        expect(aText, `${path} A has no B marker`).not.toContain("8200002");

        const b = await asB().get(`/api${path}`);
        expect(b.status, `${path} as B`).toBe(200);
        expect(b.headers["x-cache"], `${path} B must not hit A's cache`).not.toBe("HIT");
        const bText = JSON.stringify(b.body);
        expect(bText, `${path} B has its marker`).toContain("8200002");
        expect(bText, `${path} B has no A marker`).not.toContain("9100001");
        expect(bText).not.toContain("A-only");

        // A's own repeat is served from A's cache entry, still A's data.
        const a2 = await asA().get(`/api${path}`);
        expect(a2.headers["x-cache"], `${path} A repeat`).toBe("HIT");
        expect(JSON.stringify(a2.body)).not.toContain("8200002");
      }
      const yt = await asB().get("/api/youtube/analytics");
      expect(JSON.stringify(yt.body)).toContain("B-only"); // topContent title
    }, 120_000);

    it("warm as A, read as B: /dashboard/engagement-trends and /dashboard/recent-metadata", async () => {
      const day = (body: { dataPoints: Array<Record<string, unknown>> }) => body.dataPoints.at(-1)!;

      const tA = await asA().get("/api/dashboard/engagement-trends");
      expect(tA.status).toBe(200);
      expect(tA.headers["x-cache"]).toBe("MISS");
      expect(day(tA.body).youtube).toBe(6000); // 1000 + 2000 + 3000 likes, A only
      const tB = await asB().get("/api/dashboard/engagement-trends");
      expect(tB.status).toBe(200);
      expect(tB.headers["x-cache"], "B must not hit A's trends cache").not.toBe("HIT");
      expect(day(tB.body).youtube).toBe(42); // 7 + 14 + 21 likes, B only
      const tA2 = await asA().get("/api/dashboard/engagement-trends");
      expect(tA2.headers["x-cache"]).toBe("HIT");
      expect(day(tA2.body).youtube).toBe(6000);

      const rA = await asA().get("/api/dashboard/recent-metadata?limit=10");
      expect(rA.status).toBe(200);
      expect(rA.headers["x-cache"]).toBe("MISS");
      expect(JSON.stringify(rA.body)).toContain("A-only");
      const rB = await asB().get("/api/dashboard/recent-metadata?limit=10");
      expect(rB.status).toBe(200);
      expect(rB.headers["x-cache"], "B must not hit A's recent cache").not.toBe("HIT");
      expect(JSON.stringify(rB.body)).toContain("B-only");
      expect(JSON.stringify(rB.body)).not.toContain("A-only");
      const rA2 = await asA().get("/api/dashboard/recent-metadata?limit=10");
      expect(rA2.headers["x-cache"]).toBe("HIT");
      expect(JSON.stringify(rA2.body)).not.toContain("B-only");
    });

    it("B does not see A's cached /comparator", async () => {
      const cmp = "/api/comparator?platforms=youtube,instagram";
      const cmpA = await asA().get(cmp);
      expect(cmpA.status).toBe(200);
      const cmpB = await asB().get(cmp);
      expect(cmpB.headers["x-cache"]).toBe("MISS");
      await cacheDelByPattern("ws:");
      const cmpB2 = await asB().get(cmp);
      expect(cmpB.body).toEqual(cmpB2.body);
      expect(JSON.stringify(cmpA.body)).not.toEqual(JSON.stringify(cmpB.body));
      expect(JSON.stringify(cmpB.body)).not.toContain("A-only");
    });
  });

  describe("writes", () => {
    it("A's owner cannot delete B's alert rule: 404 and the rule remains", async () => {
      const res = await asA().delete(`/api/alerts/rules/${ruleBId}`);
      expect(res.status).toBe(404);
      const { rows } = await handle.pool.query("SELECT id FROM alert_rules WHERE id = $1", [ruleBId]);
      expect(rows).toHaveLength(1);
    });
  });
});
