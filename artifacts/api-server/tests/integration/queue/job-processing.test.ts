import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { asMember } from "../../utils/auth-headers.js";
import type { Express } from "express";
import { chainOf, insertChain } from "../../utils/db-chain.js";

interface MetadataRow { platform: string; contentType: string }

const state: { tokens: unknown[]; insertedMetadata: MetadataRow[] } = {
  tokens: [],
  insertedMetadata: [],
};

vi.mock("@workspace/db", async () => {
  const actual = await vi.importActual<typeof import("@workspace/db")>("@workspace/db");
  return {
    ...actual,
    db: {
      select: () => chainOf(state.tokens as Record<string, unknown>[]),
      insert: () =>
        insertChain<MetadataRow>((rows) => {
          state.insertedMetadata.push(...rows);
          return rows;
        }),
    },
  };
});

const queueAdd = vi.fn(async (_name: string, data: unknown) => ({
  id: "job-fake-1",
  data,
  updateProgress: vi.fn(async () => {}),
}));

vi.mock("bullmq", () => ({
  Queue: vi.fn(function FakeQueue() {
    return { add: queueAdd, close: vi.fn(async () => {}) };
  }),
  Worker: vi.fn(function FakeWorker() {
    return { on: vi.fn(), close: vi.fn(async () => {}) };
  }),
}));

let app: Express;

beforeAll(async () => {
  process.env["REDIS_URL"] = "redis://test:6379";
  const { buildTestApp } = await import("../../utils/test-app.js");
  app = await buildTestApp();
});

beforeEach(() => {
  state.tokens = [];
  state.insertedMetadata = [];
  queueAdd.mockClear();
});

afterAll(() => {
  delete process.env["REDIS_URL"];
  vi.restoreAllMocks();
});

describe("POST /api/metadata/sync — queued path", () => {
  // The sync runner (syncWorkspace) and the workspace-aware job payload arrive in Task 6.
  it.todo("enqueues a job when the Redis-backed queue is available - Task 6");
  it.todo("asserts data.workspaceId - Task 6");
  it.todo("uses default platforms when body omits them - Task 6");

  it("answers 501 not_implemented without enqueuing anything until the runner exists", async () => {
    const res = await asMember(app).post("/api/metadata/sync").send({ platforms: ["youtube"] });
    expect(res.status).toBe(501);
    expect(res.body).toEqual({ error: "not_implemented" });
    expect(queueAdd).not.toHaveBeenCalled();
  });

  it("rejects viewers with 403 forbidden", async () => {
    const res = await asMember(app, { role: "viewer" }).post("/api/metadata/sync").send({});
    expect(res.status).toBe(403);
    expect(res.body.error).toBe("forbidden");
  });
});
