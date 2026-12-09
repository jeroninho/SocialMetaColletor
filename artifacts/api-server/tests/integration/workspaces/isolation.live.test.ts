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
import { encryptToken } from "../../../src/utils/crypto.js";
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

const QUERY: Record<string, string> = {
  "/comparator": "?platforms=youtube,instagram",
};

const concrete = (p: string) => p.replace(/:[A-Za-z]+/g, "x") + (QUERY[p] ?? "");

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
      for (const platform of ["youtube", "instagram"]) {
        await db.insert(s.tokensTable).values({
          workspaceId: ws,
          platform,
          accountName: `${tag} ${platform}`,
          accessToken: encryptToken(`${tag}-${platform}-token`),
          scope: "openid",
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

    it("sanity: A's own listings do return A-only data", async () => {
      const rules = await asA().get("/api/alerts/rules");
      expect(rules.body.items.map((r: { name: string }) => r.name)).toEqual(["A-only"]);
      const hist = await asA().get("/api/fetch-metadata/history");
      expect(JSON.stringify(hist.body)).toContain("A-only");
      const sched = await asA().get("/api/scheduler/schedules");
      expect(JSON.stringify(sched.body)).toContain("A-only-platform");
      const recent = await asA().get("/api/dashboard/recent-metadata");
      expect(JSON.stringify(recent.body)).toContain("A-only");
    });
  });

  describe("cache", () => {
    it("B does not see A's cached /dashboard/summary and /comparator", async () => {
      const installed = installFetchMock({
        routes: [{ match: () => true, respond: () => ({ status: 500, body: {} }) }],
      });
      try {
        const cmp = "/api/comparator?platforms=youtube,instagram";
        const sumA = await asA().get("/api/dashboard/summary");
        const cmpA = await asA().get(cmp);
        expect(sumA.status).toBe(200);
        expect(cmpA.status).toBe(200);

        const sumB = await asB().get("/api/dashboard/summary");
        const cmpB = await asB().get(cmp);
        expect(sumB.headers["x-cache"]).toBe("MISS");
        expect(cmpB.headers["x-cache"]).toBe("MISS");

        // B's cold-cache result is the reference; it must differ from A's where data differs.
        await cacheDelByPattern("ws:");
        const sumB2 = await asB().get("/api/dashboard/summary");
        const cmpB2 = await asB().get(cmp);
        const { lastSyncAt: _a, ...sumBRest } = sumB.body;
        const { lastSyncAt: _b, ...sumB2Rest } = sumB2.body;
        expect(sumBRest).toEqual(sumB2Rest);
        expect(cmpB.body).toEqual(cmpB2.body);
        expect(JSON.stringify(cmpA.body)).not.toEqual(JSON.stringify(cmpB.body));
        expect(JSON.stringify(cmpB.body)).not.toContain("A-only");
        expect(JSON.stringify(sumB.body)).not.toContain("A-only");
      } finally {
        installed.restore();
      }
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
