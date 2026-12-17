import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { asMember, connectNonce } from "../../../utils/auth-headers.js";
import type { Express } from "express";

vi.mock("@workspace/db", async () => {
  const actual = await vi.importActual<typeof import("@workspace/db")>("@workspace/db");
  return {
    ...actual,
    db: {
      select: () => ({
        from: () => ({ where: () => ({ limit: async () => [] }) }),
      }),
    },
  };
});

// The mocked db has no oauth_flows table: use the in-memory flow store.
vi.mock("../../../../src/services/oauthFlows.js", () => import("../../../../tests/utils/fake-oauth-flows.js"));

let app: Express;

beforeAll(async () => {
  const { buildTestApp } = await import("../../../utils/test-app.js");
  app = await buildTestApp();
});

afterAll(() => vi.restoreAllMocks());

describe("Instagram OAuth init endpoint", () => {
  it("redirects with reason=not_configured when INSTAGRAM_CLIENT_ID is not configured", async () => {
    delete process.env["INSTAGRAM_CLIENT_ID"];
    delete process.env["INSTAGRAM_CLIENT_SECRET"];
    const res = await request(app).get(`/api/auth/instagram/connect?nonce=${await connectNonce(app)}`).redirects(0);
    expect(res.status).toBe(302);
    expect(new URL(res.headers["location"] as string).searchParams.get("reason")).toBe("not_configured");
  });

  it("redirects with state when configured", async () => {
    process.env["INSTAGRAM_CLIENT_ID"] = "ig-id";
    process.env["INSTAGRAM_CLIENT_SECRET"] = "ig-id-secret";
    const res = await request(app).get(`/api/auth/instagram/connect?nonce=${await connectNonce(app)}`).redirects(0);
    expect(res.status).toBe(302);
    expect((res.headers["location"] as string)).toContain("state=");
    delete process.env["INSTAGRAM_CLIENT_ID"];
    delete process.env["INSTAGRAM_CLIENT_SECRET"];
  });
});

describe("Instagram OAuth callback endpoint", () => {
  it("redirects with error when state mismatches", async () => {
    const res = await request(app)
      .get("/api/auth/instagram/callback?code=foo&state=bogus")
      .redirects(0);
    expect([302, 303]).toContain(res.status);
    expect((res.headers["location"] as string).toLowerCase()).toContain("error");
  });
});
