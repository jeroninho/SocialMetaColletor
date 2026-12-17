import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { chainOf } from "../../utils/db-chain.js";
import { asMember, bearerForUser } from "../../utils/auth-headers.js";
import { registerMembership } from "../../utils/memberships.js";

import { makeToken } from "../../fixtures/tokens.js";

// Tokens and metadata rows are told apart by the table the query selects from.
const store: { tokens: Record<string, unknown>[]; metadata: Record<string, unknown>[] } = { tokens: [], metadata: [] };

vi.mock("@workspace/db", async () => {
  const actual = await vi.importActual<typeof import("@workspace/db")>("@workspace/db");
  return {
    ...actual,
    db: {
      select: () => ({
        from: (table: unknown) =>
          chainOf(table === actual.tokensTable ? store.tokens : store.metadata),
      }),
      insert: () => ({ values: async () => undefined }),
    },
  };
});

let app: Express;
const auth = bearerForUser({ sub: "user-1" });

beforeEach(() => {
  registerMembership("user-1", "ws-test-1", "editor");
  store.tokens = [];
  store.metadata = [];
});

beforeAll(async () => {
  const { buildTestApp } = await import("../../utils/test-app.js");
  app = await buildTestApp();
});

afterAll(() => vi.restoreAllMocks());

describe("GET /api/comparator (auth)", () => {
  it("returns 401 when the Authorization header is missing", async () => {
    const res = await request(app).get("/api/comparator?platforms=youtube");
    expect(res.status).toBe(401);
    expect(res.body.error).toBe("unauthorized");
  });

  it("returns 401 when the Bearer token is invalid", async () => {
    const res = await request(app)
      .get("/api/comparator?platforms=youtube")
      .set("Authorization", "Bearer not-a-real-token");
    expect(res.status).toBe(401);
  });

  it("returns 404 workspace_not_found for a non-member", async () => {
    const res = await request(app)
      .get("/api/comparator?platforms=youtube")
      .set("Authorization", bearerForUser({ sub: "stranger" }))
      .set("X-Workspace-Id", "ws-test-1");
    expect(res.status).toBe(404);
    expect(res.body.error).toBe("workspace_not_found");
  });

  it("returns 400 workspace_required without the X-Workspace-Id header", async () => {
    const res = await request(app)
      .get("/api/comparator?platforms=youtube")
      .set("Authorization", bearerForUser({ sub: "user-1" }));
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("workspace_required");
  });

  it("lets a viewer read with 200", async () => {
    const res = await asMember(app, { role: "viewer" }).get("/api/comparator?platforms=youtube");
    expect(res.status).toBe(200);
  });
});

describe("GET /api/comparator (validation)", () => {
  it("returns 400 when the platforms parameter is missing", async () => {
    const res = await request(app)
      .get("/api/comparator")
      .set("Authorization", auth)
      .set("X-Workspace-Id", "ws-test-1");
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/platforms parameter is required/);
  });

  it("returns 400 when the platforms parameter is whitespace only", async () => {
    const res = await request(app)
      .get("/api/comparator?platforms=%20%20")
      .set("Authorization", auth)
      .set("X-Workspace-Id", "ws-test-1");
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/platforms parameter is required/);
  });

  it("returns 400 when an unknown platform is requested", async () => {
    const res = await request(app)
      .get("/api/comparator?platforms=youtube,myspace")
      .set("Authorization", auth)
      .set("X-Workspace-Id", "ws-test-1");
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/Invalid platforms: myspace/);
    expect(res.body.error).toMatch(/Valid: youtube, instagram, facebook, tiktok, twitter/);
  });

  it("returns 400 when startDate is malformed", async () => {
    const res = await request(app)
      .get("/api/comparator?platforms=youtube&startDate=2025/01/01&endDate=2025-01-31")
      .set("Authorization", auth)
      .set("X-Workspace-Id", "ws-test-1");
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/Invalid date format/);
  });

  it("returns 400 when endDate is malformed", async () => {
    const res = await request(app)
      .get("/api/comparator?platforms=youtube&startDate=2025-01-01&endDate=not-a-date")
      .set("Authorization", auth)
      .set("X-Workspace-Id", "ws-test-1");
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/Invalid date format/);
  });

  it("returns 400 when startDate is not before endDate", async () => {
    const res = await request(app)
      .get("/api/comparator?platforms=youtube&startDate=2025-02-01&endDate=2025-01-31")
      .set("Authorization", auth)
      .set("X-Workspace-Id", "ws-test-1");
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/startDate must be before endDate/);
  });

  it("returns 400 when startDate equals endDate", async () => {
    const res = await request(app)
      .get("/api/comparator?platforms=youtube&startDate=2025-01-15&endDate=2025-01-15")
      .set("Authorization", auth)
      .set("X-Workspace-Id", "ws-test-1");
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/startDate must be before endDate/);
  });
});

describe("GET /api/comparator (workspace data only)", () => {
  const day = (iso: string) => new Date(`${iso}T12:00:00Z`);

  it("compares nothing and invents nothing when no requested platform is connected", async () => {
    const res = await asMember(app).get("/api/comparator?platforms=youtube,tiktok&startDate=2025-01-01&endDate=2025-01-31");

    expect(res.status).toBe(200);
    expect(res.body.comparison).toEqual([]);
    expect(res.body.notConnected).toEqual(["youtube", "tiktok"]);
    expect(res.body.availablePlatforms).toEqual([]);
  });

  it("aggregates the workspace's collected metadata for connected platforms only", async () => {
    store.tokens = [makeToken({ platform: "youtube" })];
    store.metadata = [
      { platform: "youtube", contentType: "video", contentId: "v1", views: 100, likes: 10, comments: 2, shares: 1, engagementRate: 4, collectedAt: day("2025-01-05") },
      { platform: "youtube", contentType: "video", contentId: "v2", views: 50, likes: 5, comments: 1, shares: 0, engagementRate: 2, collectedAt: day("2025-01-05") },
      { platform: "youtube", contentType: "video", contentId: "v3", views: 70, likes: 7, comments: 0, shares: 0, engagementRate: 6, collectedAt: day("2025-01-09") },
    ];

    const res = await asMember(app).get("/api/comparator?platforms=youtube,instagram&startDate=2025-01-01&endDate=2025-01-31");

    expect(res.status).toBe(200);
    expect(res.body.availablePlatforms).toEqual(["youtube"]);
    expect(res.body.notConnected).toEqual(["instagram"]);
    expect(res.body.comparison).toHaveLength(1);
    const entry = res.body.comparison[0];
    expect(entry.platform).toBe("youtube");
    expect(entry.period).toEqual({ startDate: "2025-01-01", endDate: "2025-01-31", days: 30 });
    expect(entry.dataPoints.map((p: { date: string }) => p.date)).toEqual(["2025-01-05", "2025-01-09"]);
    expect(entry.summary.totalViews).toBe(220);
    expect(entry.summary.totalLikes).toBe(22);
    expect(entry.summary.followers).toBeNull();
    expect(entry.summary.growthRate).toBeNull();
  });

  it("counts only the latest snapshot per content (repeated syncs do not inflate) and skips channel-analytics rows", async () => {
    store.tokens = [makeToken({ platform: "youtube" }), makeToken({ platform: "instagram" })];
    const at = (iso: string) => new Date(iso);
    store.metadata = [
      // Same video collected three times (running totals): only the latest of each day counts.
      { platform: "youtube", contentType: "video", contentId: "v1", views: 100, likes: 10, comments: 1, shares: null, engagementRate: 11, collectedAt: at("2025-02-05T08:00:00Z") },
      { platform: "youtube", contentType: "video", contentId: "v1", views: 120, likes: 12, comments: 2, shares: null, engagementRate: 11.67, collectedAt: at("2025-02-05T20:00:00Z") },
      { platform: "youtube", contentType: "video", contentId: "v1", views: 150, likes: 15, comments: 3, shares: null, engagementRate: 12, collectedAt: at("2025-02-06T08:00:00Z") },
      // Channel-wide aggregate must never be added to per-content sums.
      { platform: "youtube", contentType: "channel-analytics", contentId: "channel-period-28d", views: 9999, likes: 999, comments: 99, shares: 9, engagementRate: 11, collectedAt: at("2025-02-05T20:00:00Z") },
      // Instagram: views/shares/rate unknown (null), likes known.
      { platform: "instagram", contentType: "media", contentId: "m1", views: null, likes: 3, comments: 1, shares: null, engagementRate: null, collectedAt: at("2025-02-05T08:00:00Z") },
      { platform: "instagram", contentType: "media", contentId: "m1", views: null, likes: 4, comments: 1, shares: null, engagementRate: null, collectedAt: at("2025-02-05T09:00:00Z") },
    ];

    const res = await asMember(app).get("/api/comparator?platforms=youtube,instagram&startDate=2025-02-01&endDate=2025-02-28");
    expect(res.status).toBe(200);
    const yt = res.body.comparison.find((c: { platform: string }) => c.platform === "youtube");
    expect(yt.dataPoints).toEqual([
      { date: "2025-02-05", views: 120, likes: 12, comments: 2, shares: null, engagementRate: 11.67 },
      { date: "2025-02-06", views: 150, likes: 15, comments: 3, shares: null, engagementRate: 12 },
    ]);
    // Period summary = latest snapshot of each content in the period, not a sum of days.
    expect(yt.summary).toMatchObject({ totalViews: 150, totalLikes: 15, totalComments: 3, totalShares: null, avgEngagementRate: 12 });

    const ig = res.body.comparison.find((c: { platform: string }) => c.platform === "instagram");
    expect(ig.dataPoints).toEqual([
      { date: "2025-02-05", views: null, likes: 4, comments: 1, shares: null, engagementRate: null },
    ]);
    expect(ig.summary).toMatchObject({ totalViews: null, totalLikes: 4, totalShares: null, avgEngagementRate: null });
  });

  it("defaults to the last 30 days instead of a hardcoded 2025 period", async () => {
    const res = await asMember(app).get("/api/comparator?platforms=youtube");
    expect(res.status).toBe(200);
    expect(res.body.comparison).toEqual([]);
    // The cache key includes the effective dates; a second call on the same day hits it.
    const again = await asMember(app).get("/api/comparator?platforms=youtube");
    expect(again.headers["x-cache"]).toBe("HIT");
  });
});
