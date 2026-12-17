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

function fbRoutes() {
  return [
    {
      match: (url: string) => url.includes("/me/posts"),
      respond: () => ({
        body: {
          data: [
            { id: "p1", message: "one", created_time: "2025-01-01T00:00:00Z", likes: { summary: { total_count: 3 } } },
            { id: "p2", message: "two", created_time: "2025-01-02T00:00:00Z" },
            { id: "p3", message: "three", created_time: "2025-01-03T00:00:00Z" },
          ],
        },
      }),
    },
    {
      match: (url: string) => url.includes("/me/accounts"),
      respond: () => ({ body: { data: [{ id: "page_123", name: "Test Page", fan_count: 5000, followers_count: 5500, access_token: "page-token" }] } }),
    },
    {
      match: (url: string) => url.includes("/page_123/insights"),
      respond: () => ({ body: { data: [{ name: "page_impressions", values: [{ value: 10000 }] }] } }),
    },
    {
      match: (url: string) => url.includes("/page_123/posts"),
      respond: () => ({ body: { data: [{ id: "p1" }, { id: "p2" }] } }),
    },
  ];
}

describe("GET /api/facebook/page", () => {
  it("returns 404 not_connected and no invented page when the workspace has no token", async () => {
    const res = await asMember(app).get("/api/facebook/page");
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "not_connected", platform: "facebook" });
    expect(JSON.stringify(res.body)).not.toContain("TechDevStudio");
  });

  it("returns the stored account name plus real followers", async () => {
    tokenStore.rows = [makeToken({ platform: "facebook", accountName: "MyPage", scope: "read_insights" })];
    const installed = installFetchMock({ routes: fbRoutes() });
    const res = await asMember(app).get("/api/facebook/page");
    installed.restore();
    expect(res.status).toBe(200);
    expect(res.body.name).toBe("MyPage");
    expect(res.body.followersCount).toBe(5500);
  });
});

describe("GET /api/facebook/posts", () => {
  it("returns 404 not_connected when the workspace has no token", async () => {
    const res = await asMember(app).get("/api/facebook/posts");
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "not_connected", platform: "facebook" });
  });

  it("returns the provider's posts with limit/offset", async () => {
    tokenStore.rows = [makeToken({ platform: "facebook" })];
    const installed = installFetchMock({ routes: fbRoutes() });
    const res = await asMember(app).get("/api/facebook/posts?limit=2&offset=1");
    installed.restore();
    expect(res.status).toBe(200);
    expect(res.body.items.map((i: { id: string }) => i.id)).toEqual(["p2", "p3"]);
    expect(res.body.limit).toBe(2);
    expect(res.body.offset).toBe(1);
  });

  it("returns 502 (never placeholder posts) when the provider fails", async () => {
    tokenStore.rows = [makeToken({ platform: "facebook" })];
    const installed = installFetchMock({ routes: [{ match: () => true, respond: () => ({ status: 500, body: {} }) }] });
    const res = await asMember(app).get("/api/facebook/posts");
    installed.restore();
    expect(res.status).toBe(502);
    expect(res.body.error).toBe("facebook_api_failed");
  });
});

describe("GET /api/facebook/analytics", () => {
  it("returns 404 not_connected when no token row exists", async () => {
    const res = await asMember(app).get("/api/facebook/analytics");
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "not_connected", platform: "facebook" });
  });

  it("returns 404 not_connected when the token is disconnected", async () => {
    tokenStore.rows = [
      makeToken({ platform: "facebook", connected: false, scope: "read_insights" }),
    ];
    const res = await asMember(app).get("/api/facebook/analytics");
    expect(res.status).toBe(404);
    expect(res.body.error).toBe("not_connected");
  });

  it("returns normalized analytics from the provider on the happy path", async () => {
    tokenStore.rows = [
      makeToken({ platform: "facebook", connected: true, scope: "read_insights" }),
    ];

    const installed = installFetchMock({
      routes: [
        {
          match: (url) => url.includes("/me/accounts"),
          respond: () => ({
            body: {
              data: [
                {
                  id: "page_123",
                  name: "Test Page",
                  fan_count: 5000,
                  followers_count: 5500,
                  access_token: "page-token",
                },
              ],
            },
          }),
        },
        {
          match: (url) => url.includes("/page_123/insights"),
          respond: () => ({
            body: {
              data: [
                { name: "page_impressions", values: [{ value: 10000 }] },
                { name: "page_impressions_unique", values: [{ value: 6000 }] },
                { name: "page_engaged_users", values: [{ value: 800 }] },
              ],
            },
          }),
        },
        {
          match: (url) => url.includes("/page_123/posts"),
          respond: () => ({
            body: { data: [{ id: "p1" }, { id: "p2" }] },
          }),
        },
      ],
    });

    const res = await asMember(app).get("/api/facebook/analytics");
    installed.restore();

    expect(res.status).toBe(200);
    expect(res.body.followerCount).toBe(5500);
    expect(res.body.totalViews).toBe(10000);
    expect(res.body.totalContent).toBe(2);
    expect(res.body.analyticsAvailable).toBe(true);
    expect(res.body.analyticsReason).toBe("ok");
    expect(res.body.normalized).toBeDefined();
  });

  it("falls back with analyticsReason=upstream_error when the provider call fails", async () => {
    tokenStore.rows = [
      makeToken({ platform: "facebook", connected: true, scope: "read_insights" }),
    ];

    const installed = installFetchMock({
      routes: [
        {
          match: () => true,
          respond: () => ({ status: 500, body: { error: "boom" } }),
        },
      ],
    });

    const res = await asMember(app).get("/api/facebook/analytics");
    installed.restore();

    expect(res.status).toBe(200);
    expect(res.body.analyticsAvailable).toBe(false);
    expect(res.body.analyticsReason).toBe("upstream_error");
  });

  it("returns analyticsReason=insufficient_scope when the connected token lacks read_insights", async () => {
    tokenStore.rows = [
      makeToken({ platform: "facebook", connected: true, scope: "public_profile" }),
    ];

    const installed = installFetchMock({
      routes: [
        {
          match: (url) => url.includes("/me/accounts"),
          respond: () => ({
            body: {
              data: [{ id: "p1", name: "x", followers_count: 10 }],
            },
          }),
        },
      ],
    });

    const res = await asMember(app).get("/api/facebook/analytics");
    installed.restore();

    expect(res.status).toBe(200);
    expect(res.body.analyticsAvailable).toBe(false);
    expect(res.body.analyticsReason).toBe("insufficient_scope");
  });
});
