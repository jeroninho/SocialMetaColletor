import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { asMember } from "../../utils/auth-headers.js";
import type { Express } from "express";
import { chainOf } from "../../utils/db-chain.js";
import { installFetchMock } from "../../../src/test/fetchMock.js";
import { makeToken } from "../../fixtures/tokens.js";

const tokenStore: { rows: ReturnType<typeof makeToken>[] } = { rows: [] };

vi.mock("@workspace/db", async () => {
  const actual = await vi.importActual<typeof import("@workspace/db")>("@workspace/db");
  return {
    ...actual,
    db: {
      select: () => chainOf(tokenStore.rows),
      insert: () => ({ values: async () => undefined }),
    },
  };
});

let app: Express;

beforeAll(async () => {
  const { buildTestApp } = await import("../../utils/test-app.js");
  app = await buildTestApp();
});

beforeEach(() => {
  tokenStore.rows = [];
});

afterAll(() => vi.restoreAllMocks());

describe("GET /api/dashboard/summary", () => {
  it("reports every platform as not connected with metrics null and no fake data when the workspace has no tokens", async () => {
    const installed = installFetchMock({ routes: [] });

    const res = await asMember(app).get("/api/dashboard/summary");
    installed.restore();

    expect(res.status).toBe(200);
    expect(res.body.totalPlatforms).toBe(5);
    expect(res.body.connectedPlatforms).toBe(0);
    expect(Array.isArray(res.body.platformBreakdown)).toBe(true);
    expect(res.body.platformBreakdown).toHaveLength(5);
    for (const p of res.body.platformBreakdown) {
      expect(p.connected).toBe(false);
      expect(p.analyticsAvailable).toBe(false);
      expect(p.metrics).toBeNull();
    }
    // Nothing reported anything: totals are unknown (null), never an invented 0.
    expect(res.body.totalFollowers).toBeNull();
    expect(res.body.totalViews).toBeNull();
    expect(res.body.totalContent).toBeNull();
    expect(res.body.totalEngagements).toBeNull();
    expect(res.body.averageEngagementRate).toBeNull();
    expect(JSON.stringify(res.body)).not.toContain("TechDevChannel");
  });

  it("aggregates totals only across platforms that returned metrics", async () => {
    tokenStore.rows = [
      makeToken({ platform: "youtube", scope: "openid", connected: true }),
    ];
    const installed = installFetchMock({
      routes: [
        {
          match: (url) => url.includes("youtube/v3/channels"),
          respond: () => ({
            body: { items: [{ id: "UC", snippet: { title: "T", description: "", publishedAt: "2020-01-01T00:00:00Z" }, statistics: { subscriberCount: "700", viewCount: "9000", videoCount: "4" } }] },
          }),
        },
        { match: (url) => url.includes("youtube/v3/playlistItems"), respond: () => ({ body: { items: [] } }) },
        { match: () => true, respond: () => ({ status: 500, body: {} }) },
      ],
    });

    const res = await asMember(app).get("/api/dashboard/summary");
    installed.restore();

    expect(res.status).toBe(200);
    const withMetrics = res.body.platformBreakdown.filter((p: { metrics: unknown }) => p.metrics);
    const sumFollowers = withMetrics.reduce(
      (s: number, p: { metrics: { followers: number } }) => s + p.metrics.followers,
      0,
    );
    expect(res.body.totalFollowers).toBe(sumFollowers);
    expect(res.body.totalFollowers).toBe(700);
    expect(res.body.totalViews).toBe(9000);
    // No analytics scope and no recent videos: rate and engagement count are unknown.
    expect(res.body.averageEngagementRate).toBeNull();
    expect(res.body.totalEngagements).toBeNull();
    const yt = res.body.platformBreakdown.find((p: { platform: string }) => p.platform === "youtube");
    expect(yt.analyticsAvailable).toBe(false);
    expect(yt.metrics).toMatchObject({ reach: null, impressions: null, ctr: null, watchTimeMinutes: null, engagementRate: null });
    for (const p of res.body.platformBreakdown) {
      if (p.platform !== "youtube") expect(p.metrics).toBeNull();
    }
  });

  it("includes analyticsAvailable=false when token is connected but provider call fails (resilient)", async () => {
    tokenStore.rows = [
      makeToken({ platform: "youtube", scope: "openid", connected: true }),
    ];

    const installed = installFetchMock({
      routes: [
        {
          match: () => true,
          respond: () => ({ status: 500, body: { error: "boom" } }),
        },
      ],
    });

    const res = await asMember(app).get("/api/dashboard/summary");
    installed.restore();

    expect(res.status).toBe(200);
    const yt = res.body.platformBreakdown.find(
      (p: { platform: string }) => p.platform === "youtube",
    );
    expect(yt.connected).toBe(true);
    expect(yt.analyticsAvailable).toBe(false);
    expect(yt.metrics).toBeNull();
  });
});
