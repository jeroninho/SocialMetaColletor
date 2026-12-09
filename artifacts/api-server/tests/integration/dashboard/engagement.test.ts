import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { asMember } from "../../utils/auth-headers.js";
import type { Express } from "express";
import { chainOf } from "../../utils/db-chain.js";

const store = vi.hoisted(() => ({ metadata: [] as Record<string, unknown>[] }));

vi.mock("@workspace/db", async () => {
  const actual = await vi.importActual<typeof import("@workspace/db")>("@workspace/db");
  return {
    ...actual,
    db: {
      select: () => chainOf(store.metadata),
      insert: () => ({ values: async () => undefined }),
    },
  };
});

let app: Express;

beforeAll(async () => {
  const { buildTestApp } = await import("../../utils/test-app.js");
  app = await buildTestApp();
});

afterAll(() => vi.restoreAllMocks());

describe("GET /api/dashboard/engagement-trends", () => {
  it("returns an empty 90-day dataset (no invented points) when nothing was collected", async () => {
    const res = await asMember(app).get("/api/dashboard/engagement-trends");
    expect(res.status).toBe(200);
    expect(res.body.period).toBe("last-90-days");
    expect(res.body.dataPoints).toEqual([]);
  });

  it("uses only the latest snapshot per content and day, excluding channel-analytics rows", async () => {
    const base = new Date(Date.now() - 2 * 86400_000);
    base.setUTCHours(10, 0, 0, 0);
    const at = (h: number) => new Date(base.getTime() + h * 3600_000);
    const day = at(0).toISOString().slice(0, 10);
    // Same video collected twice the same day (running totals), plus the channel aggregate.
    store.metadata = [
      { platform: "youtube", contentType: "video", contentId: "v1", likes: 10, comments: 2, shares: null, collectedAt: at(0) },
      { platform: "youtube", contentType: "video", contentId: "v1", likes: 15, comments: 5, shares: null, collectedAt: at(1) },
      { platform: "youtube", contentType: "channel-analytics", contentId: "channel-period-28d", likes: 900, comments: 90, shares: 9, collectedAt: at(1) },
      { platform: "facebook", contentType: "post", contentId: "p1", likes: 1, comments: 1, shares: 1, collectedAt: at(0) },
    ];
    try {
      const res = await asMember(app, { workspaceId: "ws-trends-snapshots" }).get("/api/dashboard/engagement-trends");
      expect(res.status).toBe(200);
      expect(res.body.dataPoints).toEqual([
        // Platforms without data that day are null (unknown), not 0.
        { date: day, youtube: 20, instagram: null, facebook: 3, tiktok: null, twitter: null },
      ]);
    } finally {
      store.metadata = [];
    }
  });
});

describe("GET /api/dashboard/recent-metadata", () => {
  it("returns no items (never placeholder entries) when the metadata table is empty", async () => {
    const res = await asMember(app).get("/api/dashboard/recent-metadata?limit=5");
    expect(res.status).toBe(200);
    expect(res.body.items).toEqual([]);
    expect(res.body.total).toBe(0);
  });

  it("defaults limit when not provided", async () => {
    const res = await asMember(app).get("/api/dashboard/recent-metadata");
    expect(res.status).toBe(200);
    expect(res.body.items).toEqual([]);
  });
});
