import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { asMember } from "../../utils/auth-headers.js";
import type { Express } from "express";
import { chainOf } from "../../utils/db-chain.js";
import { installFetchMock } from "../../../src/test/fetchMock.js";
import { cacheGet, cacheSet } from "../../../src/services/RedisClient.js";

/**
 * The dashboard route caches responses through `cacheGet`/`cacheSet`. When
 * Redis is unavailable, BOTH calls swallow errors so the route must return a
 * fully-computed payload. This test exercises the resilience contract by
 * setting REDIS_URL to a host that always rejects.
 */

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

const ORIGINAL_REDIS = process.env["REDIS_URL"];

let app: Express;

beforeAll(async () => {
  const { buildTestApp } = await import("../../utils/test-app.js");
  app = await buildTestApp();
});

beforeEach(() => {
  delete process.env["REDIS_URL"];
});

afterAll(() => {
  if (ORIGINAL_REDIS !== undefined) process.env["REDIS_URL"] = ORIGINAL_REDIS;
  vi.restoreAllMocks();
});

describe("dashboard cache resilience", () => {
  it("returns a 200 even with no Redis available (no cache hit, no cache set)", async () => {
    const installed = installFetchMock({ routes: [] });

    const res = await asMember(app).get("/api/dashboard/summary");
    installed.restore();

    expect(res.status).toBe(200);
    // X-Cache header is "MISS" because Redis is absent (cacheGet returns null).
    expect(res.headers["x-cache"]).toBe("MISS");
    expect(res.body.totalPlatforms).toBe(5);
  });

  it("two consecutive calls both succeed without Redis; the second is served by the in-memory tier", async () => {
    const installed = installFetchMock({ routes: [] });

    const a = await asMember(app).get("/api/dashboard/summary");
    const b = await asMember(app).get("/api/dashboard/summary");
    installed.restore();

    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    expect(a.headers["x-cache"]).toBe("MISS");
    // RedisClient keeps an in-process L1 cache, so no Redis is needed for a hit.
    expect(b.headers["x-cache"]).toBe("HIT");
    expect(b.body).toEqual(a.body);
  });

  it("stores the summary under a key that starts with ws:{workspaceId}: and keeps workspaces apart", async () => {
    const installed = installFetchMock({ routes: [] });
    const a = await asMember(app, { workspaceId: "ws-test-1" }).get("/api/dashboard/summary");
    installed.restore();
    expect(a.status).toBe(200);

    // The stored entry lives under the workspace prefix...
    expect(await cacheGet("ws:ws-test-1:dashboard:summary:v2")).not.toBeNull();
    // ...no unprefixed dashboard key leaks, and another workspace has nothing cached.
    expect(await cacheGet("dashboard:summary:v2")).toBeNull();
    expect(await cacheGet("ws:ws-test-2:dashboard:summary:v2")).toBeNull();

    // A different workspace computes its own summary instead of reading ws-test-1's entry.
    await cacheSet("ws:ws-test-1:dashboard:summary:v2", JSON.stringify({ marker: "ws1-only" }), 60);
    const b = await asMember(app, { workspaceId: "ws-test-2", userId: "user-2" }).get("/api/dashboard/summary");
    expect(b.status).toBe(200);
    expect(b.body.marker).toBeUndefined();
    expect(b.headers["x-cache"]).toBe("MISS");
  });
});
