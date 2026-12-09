import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { asMember } from "../../utils/auth-headers.js";
import type { Express } from "express";
import { chainOf } from "../../utils/db-chain.js";
import { installFetchMock } from "../../../src/test/fetchMock.js";
import { makeToken, type FixtureToken } from "../../fixtures/tokens.js";

const tokenStore: { rows: FixtureToken[] } = { rows: [] };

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

function igRoutes() {
  const recent = new Date(Date.now() - 86400_000).toISOString();
  return [
    {
      match: (url: string) => url.includes("graph.instagram.com/me/media"),
      respond: () => ({
        body: {
          data: [
            { id: "m1", caption: "one", like_count: 100, comments_count: 20, timestamp: recent },
            { id: "m2", caption: "two", like_count: 50, comments_count: 5, timestamp: recent },
          ],
        },
      }),
    },
    {
      match: (url: string) => url.includes("graph.instagram.com/me?") || url.endsWith("graph.instagram.com/me"),
      respond: () => ({ body: { id: "ig1", username: "tester", account_type: "PERSONAL", media_count: 12 } }),
    },
    {
      match: (url: string) => url.includes("graph.facebook.com/v18.0/me/media"),
      respond: () => ({
        body: {
          data: [
            { id: "m1", caption: "one", like_count: 100, comments_count: 20, timestamp: recent },
            { id: "m2", caption: "two", like_count: 50, comments_count: 5, timestamp: recent },
            { id: "m3", caption: "three", like_count: 1, comments_count: 0, timestamp: recent },
          ],
        },
      }),
    },
  ];
}

describe("GET /api/instagram/profile", () => {
  it("returns 404 not_connected and no invented profile when the workspace has no token", async () => {
    const res = await asMember(app).get("/api/instagram/profile");
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "not_connected", platform: "instagram" });
    expect(JSON.stringify(res.body)).not.toContain("techdevstudio");
  });

  it("returns the stored account name plus real provider numbers", async () => {
    tokenStore.rows = [makeToken({ platform: "instagram", accountName: "myhandle" })];
    const installed = installFetchMock({ routes: igRoutes() });
    const res = await asMember(app).get("/api/instagram/profile");
    installed.restore();
    expect(res.status).toBe(200);
    expect(res.body.username).toBe("myhandle");
    // Total media_count of the account (12), not the 28-day post count; followers unknown without the insights scope.
    expect(res.body.mediaCount).toBe(12);
    expect(res.body.followersCount).toBeNull();
  });
});

describe("GET /api/instagram/media", () => {
  it("returns 404 not_connected when the workspace has no token", async () => {
    const res = await asMember(app).get("/api/instagram/media");
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "not_connected", platform: "instagram" });
  });

  it("returns the provider's media with limit/offset", async () => {
    tokenStore.rows = [makeToken({ platform: "instagram" })];
    const installed = installFetchMock({ routes: igRoutes() });
    const res = await asMember(app).get("/api/instagram/media?limit=2&offset=1");
    installed.restore();
    expect(res.status).toBe(200);
    expect(res.body.items.map((i: { id: string }) => i.id)).toEqual(["m2", "m3"]);
    expect(res.body.limit).toBe(2);
    expect(res.body.offset).toBe(1);
  });

  it("returns 502 (never placeholder media) when the provider fails", async () => {
    tokenStore.rows = [makeToken({ platform: "instagram" })];
    const installed = installFetchMock({ routes: [{ match: () => true, respond: () => ({ status: 500, body: {} }) }] });
    const res = await asMember(app).get("/api/instagram/media");
    installed.restore();
    expect(res.status).toBe(502);
    expect(res.body.error).toBe("instagram_api_failed");
  });
});

describe("GET /api/instagram/analytics", () => {
  it("returns 404 not_connected when no token row exists", async () => {
    const res = await asMember(app).get("/api/instagram/analytics");
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "not_connected", platform: "instagram" });
  });

  it("returns 404 not_connected when the token is disconnected", async () => {
    tokenStore.rows = [
      makeToken({ platform: "instagram", connected: false, scope: "user_media" }),
    ];
    const res = await asMember(app).get("/api/instagram/analytics");
    expect(res.status).toBe(404);
    expect(res.body.error).toBe("not_connected");
  });

  it("Basic Display token: real post count only; views/followers unknown and analytics unavailable", async () => {
    tokenStore.rows = [
      makeToken({ platform: "instagram", connected: true, scope: "user_profile,user_media" }),
    ];

    const recentTimestamp = new Date(Date.now() - 86400_000).toISOString();
    const installed = installFetchMock({
      routes: [
        {
          match: (url) => url.includes("graph.instagram.com/me/media"),
          respond: () => ({
            body: {
              data: [
                { id: "m1", like_count: 100, comments_count: 20, timestamp: recentTimestamp },
                { id: "m2", like_count: 50, comments_count: 5, timestamp: recentTimestamp },
              ],
            },
          }),
        },
        {
          match: (url) =>
            url.includes("graph.instagram.com/me?") || url.endsWith("graph.instagram.com/me"),
          respond: () => ({
            body: { id: "ig1", username: "tester", account_type: "PERSONAL", media_count: 12 },
          }),
        },
      ],
    });

    const res = await asMember(app).get("/api/instagram/analytics");
    installed.restore();

    expect(res.status).toBe(200);
    expect(res.body.totalContent).toBe(2);
    // likes+comments (175) must never be reported as views (spec 6.9).
    expect(res.body.totalViews).toBeNull();
    expect(res.body.followerCount).toBeNull();
    expect(res.body.averageEngagementRate).toBeNull();
    expect(res.body.totalLikes).toBeUndefined();
    expect(res.body.analyticsAvailable).toBe(false);
    expect(res.body.analyticsReason).toBe("insufficient_scope");
  });

  it("falls back with analyticsReason=upstream_error when the provider call fails", async () => {
    tokenStore.rows = [
      makeToken({ platform: "instagram", connected: true, scope: "user_media" }),
    ];

    const installed = installFetchMock({
      routes: [
        {
          match: () => true,
          respond: () => ({ status: 500, body: { error: "boom" } }),
        },
      ],
    });

    const res = await asMember(app).get("/api/instagram/analytics");
    installed.restore();

    expect(res.status).toBe(200);
    expect(res.body.analyticsAvailable).toBe(false);
    expect(res.body.analyticsReason).toBe("upstream_error");
  });
});
