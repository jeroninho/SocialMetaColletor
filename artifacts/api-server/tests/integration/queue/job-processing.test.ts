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
  it("enqueues a job when the Redis-backed queue is available and answers 202 { jobId }", async () => {
    const res = await asMember(app).post("/api/metadata/sync").send({ platforms: ["youtube"] });
    expect(res.status).toBe(202);
    expect(res.body).toEqual({ jobId: "job-fake-1" });
    expect(queueAdd).toHaveBeenCalledTimes(1);
    expect(state.insertedMetadata).toHaveLength(0);
  });

  it("puts workspaceId, platforms and requestedBy in the job data", async () => {
    await asMember(app).post("/api/metadata/sync").send({ platforms: ["facebook"] });
    const data = queueAdd.mock.calls[0]![1] as Record<string, unknown>;
    expect(data).toEqual({ workspaceId: "ws-test-1", platforms: ["facebook"], requestedBy: "user-1" });
  });

  it("uses default platforms when body omits them", async () => {
    await asMember(app).post("/api/metadata/sync").send({});
    const data = queueAdd.mock.calls[0]![1] as { platforms: string[] };
    expect(data.platforms).toEqual(["youtube", "instagram", "facebook"]);
  });

  it("dedupes platforms", async () => {
    const res = await asMember(app).post("/api/metadata/sync").send({ platforms: ["youtube", "youtube", "facebook"] });
    expect(res.status).toBe(202);
    const data = queueAdd.mock.calls[0]![1] as { platforms: string[] };
    expect(data.platforms).toEqual(["youtube", "facebook"]);
  });

  it("rejects platforms the runner does not support, non-strings and oversized lists with 400", async () => {
    for (const platforms of [["tiktok"], ["youtube", "twitter"], ["nope"], [1], Array(50).fill("youtube")]) {
      const res = await asMember(app).post("/api/metadata/sync").send({ platforms });
      expect(res.status, JSON.stringify(platforms).slice(0, 40)).toBe(400);
      expect(res.body.error).toBe("invalid_platforms");
    }
    expect(queueAdd).not.toHaveBeenCalled();
  });

  it("rejects viewers with 403 forbidden", async () => {
    const res = await asMember(app, { role: "viewer" }).post("/api/metadata/sync").send({});
    expect(res.status).toBe(403);
    expect(res.body.error).toBe("forbidden");
  });
});
