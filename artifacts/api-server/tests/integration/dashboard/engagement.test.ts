import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { asMember } from "../../utils/auth-headers.js";
import type { Express } from "express";
import { chainOf } from "../../utils/db-chain.js";

vi.mock("@workspace/db", async () => {
  const actual = await vi.importActual<typeof import("@workspace/db")>("@workspace/db");
  return {
    ...actual,
    db: {
      select: () => chainOf([]),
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
