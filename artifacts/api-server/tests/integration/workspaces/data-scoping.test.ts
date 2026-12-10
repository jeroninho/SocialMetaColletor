import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Express } from "express";
import { chainOf, insertChain } from "../../utils/db-chain.js";
import { asMember } from "../../utils/auth-headers.js";
import { installFetchMock } from "../../../src/test/fetchMock.js";
import { activeTimers } from "../../../src/routes/scheduler.js";
import { cacheGet, cacheSet, providerMetricsKey } from "../../../src/services/RedisClient.js";

/**
 * Workspace scoping of writes: roles (viewer 403, editor ok), `workspace_id` /
 * `created_by` stored on inserts, and cache invalidation limited to the caller's
 * workspace. DB is mocked; filtering itself is covered by the live tests.
 */

const state = {
  inserted: [] as Record<string, unknown>[],
  deleted: 0,
  rows: [] as Record<string, unknown>[],
  deleteReturns: [] as Record<string, unknown>[],
};

vi.mock("@workspace/db", async () => {
  const actual = await vi.importActual<typeof import("@workspace/db")>("@workspace/db");
  const insert = () =>
    insertChain<Record<string, unknown>>((rows) => {
      state.inserted.push(...rows);
      return rows.map((r, i) => ({ id: i + 1, ...r }));
    });
  return {
    ...actual,
    db: {
      select: () => chainOf(state.rows),
      insert,
      delete: () => ({
        where: () => {
          state.deleted++;
          return {
            then: (ok: (v: undefined) => unknown) => Promise.resolve(undefined).then(ok),
            returning: async () => state.deleteReturns,
          };
        },
      }),
      transaction: async (fn: (tx: unknown) => Promise<void>) =>
        fn({
          execute: async () => undefined,
          select: () => chainOf([{ value: 0 }]),
          insert,
        }),
    },
  };
});

let app: Express;

beforeAll(async () => {
  delete process.env["REDIS_URL"];
  const { buildTestApp } = await import("../../utils/test-app.js");
  app = await buildTestApp();
});

beforeEach(() => {
  state.inserted = [];
  state.deleted = 0;
  state.rows = [];
  state.deleteReturns = [];
});

afterAll(() => vi.restoreAllMocks());

const RULE = { name: "Views", platform: "youtube", metric: "views", condition: "above", threshold: 100, channel: "email", email: "a@b.co" };

describe("alerts: roles and workspace ownership", () => {
  it("rejects a viewer creating a rule with 403 forbidden", async () => {
    const res = await asMember(app, { role: "viewer" }).post("/api/alerts/rules").send(RULE);
    expect(res.status).toBe(403);
    expect(res.body.error).toBe("forbidden");
    expect(state.inserted).toHaveLength(0);
  });

  it("lets an editor create a rule: 201 with workspace_id and created_by stored", async () => {
    const res = await asMember(app, { role: "editor" }).post("/api/alerts/rules").send(RULE);
    expect(res.status).toBe(201);
    expect(state.inserted).toHaveLength(1);
    expect(state.inserted[0]).toMatchObject({ workspaceId: "ws-test-1", createdBy: "user-1" });
    expect(state.inserted[0]).not.toHaveProperty("userId");
  });

  it("rejects a viewer on toggle, delete and test with 403", async () => {
    const viewer = () => asMember(app, { role: "viewer" });
    expect((await viewer().patch("/api/alerts/rules/1/toggle")).status).toBe(403);
    expect((await viewer().delete("/api/alerts/rules/1")).status).toBe(403);
    expect((await viewer().post("/api/alerts/test").send({ channel: "email", email: "a@b.co" })).status).toBe(403);
    expect(state.deleted).toBe(0);
  });

  it("lets a viewer read rules and history", async () => {
    expect((await asMember(app, { role: "viewer" }).get("/api/alerts/rules")).status).toBe(200);
    expect((await asMember(app, { role: "viewer" }).get("/api/alerts/history")).status).toBe(200);
  });
});

describe("scheduler: roles and workspace ownership", () => {
  afterEach(() => vi.useRealTimers());

  it("rejects a viewer creating a schedule with 403 and lets a viewer list", async () => {
    const post = await asMember(app, { role: "viewer" }).post("/api/scheduler/schedules").send({ platforms: ["youtube"], intervalMinutes: 30 });
    expect(post.status).toBe(403);
    expect((await asMember(app, { role: "viewer" }).get("/api/scheduler/schedules")).status).toBe(200);
  });

  it("stores workspace_id and created_by when an editor creates a schedule", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const res = await asMember(app, { role: "editor" }).post("/api/scheduler/schedules").send({ platforms: ["youtube"], intervalMinutes: 30 });
    expect(res.status).toBe(201);
    expect(state.inserted[0]).toMatchObject({ workspaceId: "ws-test-1", createdBy: "user-1", platforms: "youtube" });
    vi.clearAllTimers();
  });
});

describe("scheduler: only platforms the sync runner supports", () => {
  it("rejects tiktok/twitter (the runner throws 'Sync not supported') with 400 and inserts nothing", async () => {
    for (const platforms of [["tiktok"], ["youtube", "twitter"], ["nope"]]) {
      const res = await asMember(app, { role: "editor" }).post("/api/scheduler/schedules").send({ platforms, intervalMinutes: 30 });
      expect(res.status, platforms.join(",")).toBe(400);
    }
    expect(state.inserted).toHaveLength(0);
  });
});

describe("scheduler: cross-workspace delete", () => {
  afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); });

  it("404s and keeps the owning workspace's timer when another workspace deletes its schedule id", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const created = await asMember(app, { role: "editor", workspaceId: "ws-test-1" })
      .post("/api/scheduler/schedules").send({ platforms: ["youtube"], intervalMinutes: 30 });
    expect(created.status).toBe(201);
    const id = created.body.id as number;
    expect(activeTimers.has(id)).toBe(true);

    state.deleteReturns = []; // scoped delete matches nothing for ws-test-2
    const res = await asMember(app, { role: "editor", workspaceId: "ws-test-2", userId: "user-2" })
      .delete(`/api/scheduler/schedules/${id}`);
    expect(res.status).toBe(404);
    expect(res.body.error).toBe("Schedule not found");
    expect(activeTimers.has(id)).toBe(true);

    state.deleteReturns = [{ id }]; // owner workspace matches the row
    const own = await asMember(app, { role: "editor", workspaceId: "ws-test-1" })
      .delete(`/api/scheduler/schedules/${id}`);
    expect(own.status).toBe(200);
    expect(activeTimers.has(id)).toBe(false);
  });
});

describe("fetch-metadata: roles", () => {
  it("rejects a viewer with 403 and lets a viewer read the history", async () => {
    const post = await asMember(app, { role: "viewer" }).post("/api/fetch-metadata").send({ url: "https://www.facebook.com/x/posts/1" });
    expect(post.status).toBe(403);
    expect((await asMember(app, { role: "viewer" }).get("/api/fetch-metadata/history")).status).toBe(200);
  });
});

describe("auth: manual connect and disconnect", () => {
  it("rejects a viewer on connect and disconnect with 403", async () => {
    const viewer = () => asMember(app, { role: "viewer" });
    expect((await viewer().post("/api/auth/youtube/connect").send({ accessToken: "t", accountName: "A" })).status).toBe(403);
    expect((await viewer().post("/api/auth/youtube/disconnect")).status).toBe(403);
    expect(state.deleted).toBe(0);
  });

  it("stores the manually connected token under the caller's workspace", async () => {
    const installed = installFetchMock({ routes: [{ match: (u) => u.includes("youtube/v3/channels"), respond: () => ({ status: 200, body: { items: [] } }) }] });
    const res = await asMember(app, { role: "editor" }).post("/api/auth/youtube/connect").send({ accessToken: "tok", accountName: "Chan" });
    installed.restore();
    expect(res.status).toBe(200);
    expect(state.inserted[0]).toMatchObject({ workspaceId: "ws-test-1", platform: "youtube", accountName: "Chan" });
  });

  it("disconnect invalidates only ws:ws-test-1:* and keeps other workspaces and global keys", async () => {
    await cacheSet("ws:ws-test-1:youtube:analytics:v1", "{}", 60);
    await cacheSet("ws:ws-test-1:dashboard:summary:v2", "{}", 60);
    await cacheSet(`ws:ws-test-1:${providerMetricsKey("youtube", 28)}`, "{}", 60);
    await cacheSet("ws:ws-test-2:youtube:analytics:v1", "{}", 60);
    await cacheSet("ws:ws-test-2:dashboard:summary:v2", "{}", 60);
    await cacheSet("auth:config:youtube", "{}", 60);

    const res = await asMember(app, { role: "editor", workspaceId: "ws-test-1" }).post("/api/auth/youtube/disconnect");
    expect(res.status).toBe(200);
    expect(state.deleted).toBe(1);

    expect(await cacheGet("ws:ws-test-1:youtube:analytics:v1")).toBeNull();
    expect(await cacheGet("ws:ws-test-1:dashboard:summary:v2")).toBeNull();
    expect(await cacheGet(`ws:ws-test-1:${providerMetricsKey("youtube", 28)}`)).toBeNull();
    expect(await cacheGet("ws:ws-test-2:youtube:analytics:v1")).not.toBeNull();
    expect(await cacheGet("ws:ws-test-2:dashboard:summary:v2")).not.toBeNull();
    expect(await cacheGet("auth:config:youtube")).not.toBeNull();
  });
});
