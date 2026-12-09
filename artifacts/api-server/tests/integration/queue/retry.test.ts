import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { asMember } from "../../utils/auth-headers.js";
import type { Express } from "express";
import { chainOf, insertChain } from "../../utils/db-chain.js";

interface MetadataRow { platform: string }

const state = { tokens: [] as unknown[], inserted: [] as MetadataRow[] };

vi.mock("@workspace/db", async () => {
  const actual = await vi.importActual<typeof import("@workspace/db")>("@workspace/db");
  return {
    ...actual,
    db: {
      select: () => chainOf(state.tokens as Record<string, unknown>[]),
      insert: () =>
        insertChain<MetadataRow>((rows) => {
          state.inserted.push(...rows);
          return rows;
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
  state.tokens = [];
  state.inserted = [];
});

afterAll(() => vi.restoreAllMocks());

describe("POST /api/metadata/sync — synchronous fallback", () => {
  // The in-process sync runner arrives in Task 6.
  it.todo("runs the in-process sync runner when REDIS_URL is absent - Task 6");
  it.todo("returns 500 + sync_failed when the runner fails - Task 6");

  it("never writes fake rows: answers 501 and inserts nothing when REDIS_URL is absent", async () => {
    const res = await asMember(app)
      .post("/api/metadata/sync")
      .send({ platforms: ["youtube", "facebook"] });

    expect(res.status).toBe(501);
    expect(res.body).toEqual({ error: "not_implemented" });
    expect(state.inserted).toHaveLength(0);
  });
});
