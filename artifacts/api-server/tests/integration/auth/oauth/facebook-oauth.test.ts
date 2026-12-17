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

describe("Facebook OAuth init endpoint", () => {
  it("redirects with reason=not_configured when FACEBOOK_CLIENT_ID is not configured", async () => {
    delete process.env["FACEBOOK_CLIENT_ID"];
    delete process.env["FACEBOOK_CLIENT_SECRET"];
    const res = await request(app).get(`/api/auth/facebook/connect?nonce=${await connectNonce(app)}`).redirects(0);
    expect(res.status).toBe(302);
    expect(new URL(res.headers["location"] as string).searchParams.get("reason")).toBe("not_configured");
  });

  it("redirects to Facebook OAuth dialog when configured", async () => {
    process.env["FACEBOOK_CLIENT_ID"] = "fb-id";
    process.env["FACEBOOK_CLIENT_SECRET"] = "fb-id-secret";
    const res = await request(app).get(`/api/auth/facebook/connect?nonce=${await connectNonce(app)}`).redirects(0);
    expect(res.status).toBe(302);
    expect((res.headers["location"] as string).toLowerCase()).toContain("facebook");
    delete process.env["FACEBOOK_CLIENT_ID"];
    delete process.env["FACEBOOK_CLIENT_SECRET"];
  });
});
