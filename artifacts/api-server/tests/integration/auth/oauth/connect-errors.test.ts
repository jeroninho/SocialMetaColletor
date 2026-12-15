/**
 * OAuth flow errors (spec 5.4): every failure of GET /auth/{p}/connect and of
 * every /callback is a 302 to /connections?oauth_status=error&platform=<p>&reason=<code>,
 * never JSON and never the provider's raw text. DB is mocked; flows are in memory.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { asMember, connectNonce } from "../../../utils/auth-headers.js";
import { registerMembership } from "../../../utils/memberships.js";
import { installFetchMock } from "../../../../src/test/fetchMock.js";

const captured: { rows: Record<string, unknown>[] } = { rows: [] };

vi.mock("@workspace/db", async () => {
  const actual = await vi.importActual<typeof import("@workspace/db")>("@workspace/db");
  return {
    ...actual,
    db: {
      insert: () => ({
        values: (row: Record<string, unknown>) => {
          captured.rows.push(row);
          const done = Promise.resolve(undefined);
          return Object.assign(done, { onConflictDoUpdate: () => done });
        },
      }),
      // No oauth_credentials rows: credentials come only from the (stubbed) env.
      select: () => ({
        from: () => ({ where: () => ({ limit: async () => [] }) }),
      }),
    },
  };
});

// In-memory flows, wrapped in spies so a test can make them throw (DB down).
vi.mock("../../../../src/services/oauthFlows.js", async () => {
  const fake = await import("../../../utils/fake-oauth-flows.js");
  return {
    ...fake,
    createConnectNonce: vi.fn(fake.createConnectNonce),
    consumeConnectNonce: vi.fn(fake.consumeConnectNonce),
    consumeOauthState: vi.fn(fake.consumeOauthState),
  };
});

const PLATFORMS = ["youtube", "instagram", "facebook", "tiktok", "twitter", "ga4", "threads"] as const;

const ENV_KEYS: Record<string, [string, string]> = {
  youtube: ["YOUTUBE_CLIENT_ID", "YOUTUBE_CLIENT_SECRET"],
  instagram: ["INSTAGRAM_CLIENT_ID", "INSTAGRAM_CLIENT_SECRET"],
  facebook: ["FACEBOOK_CLIENT_ID", "FACEBOOK_CLIENT_SECRET"],
  tiktok: ["TIKTOK_CLIENT_KEY", "TIKTOK_CLIENT_SECRET"],
  twitter: ["TWITTER_CLIENT_ID", "TWITTER_CLIENT_SECRET"],
  threads: ["THREADS_CLIENT_ID", "THREADS_CLIENT_SECRET"],
};

/** Empty strings count as "not configured" in getCreds, and override a loaded .env. */
function stubNoCreds(): void {
  for (const [id, secret] of Object.values(ENV_KEYS)) {
    vi.stubEnv(id, "");
    vi.stubEnv(secret, "");
  }
}

function stubAllCreds(): void {
  for (const [p, [id, secret]] of Object.entries(ENV_KEYS)) {
    vi.stubEnv(id, `${p}-client`);
    vi.stubEnv(secret, `${p}-secret`);
  }
}

let app: Express;
let flows: typeof import("../../../../src/services/oauthFlows.js");

beforeAll(async () => {
  const { buildTestApp } = await import("../../../utils/test-app.js");
  app = await buildTestApp();
  flows = await import("../../../../src/services/oauthFlows.js");
});

beforeEach(() => {
  captured.rows = [];
  stubAllCreds();
});

afterAll(() => vi.restoreAllMocks());

/** Asserts the redirect contract and returns the parsed location. */
function expectErrorRedirect(
  res: request.Response,
  platform: string | null,
  reason: string,
): URL {
  expect(res.status).toBe(302);
  expect(res.headers["content-type"] ?? "").not.toMatch(/application\/json/);
  const location = new URL(res.headers["location"] as string);
  expect(location.pathname).toBe("/connections");
  expect(location.searchParams.get("oauth_status")).toBe("error");
  if (platform) expect(location.searchParams.get("platform")).toBe(platform);
  expect(location.searchParams.get("reason")).toBe(reason);
  // Only the code travels: never a provider/English message.
  expect(location.searchParams.get("message")).toBeNull();
  return location;
}

async function obtainState(platform: string): Promise<string> {
  const res = await request(app).get(`/api/auth/${platform}/connect?nonce=${await connectNonce(app)}`).redirects(0);
  expect(res.status).toBe(302);
  const state = new URL(res.headers["location"] as string).searchParams.get("state");
  expect(state).toBeTruthy();
  return state!;
}

describe("GET /auth/{p}/connect errors redirect", () => {
  for (const p of PLATFORMS) {
    it(`${p}: missing nonce -> reason=flow_expired`, async () => {
      const res = await request(app).get(`/api/auth/${p}/connect`).redirects(0);
      expectErrorRedirect(res, p, "flow_expired");
    });

    it(`${p}: unknown/used nonce -> reason=flow_expired`, async () => {
      const res = await request(app).get(`/api/auth/${p}/connect?nonce=does-not-exist`).redirects(0);
      expectErrorRedirect(res, p, "flow_expired");
    });

    it(`${p}: no credentials -> reason=not_configured`, async () => {
      stubNoCreds();
      const res = await request(app).get(`/api/auth/${p}/connect?nonce=${await connectNonce(app)}`).redirects(0);
      expectErrorRedirect(res, p, "not_configured");
    });
  }

  it("a reused nonce -> reason=flow_expired", async () => {
    const nonce = await connectNonce(app);
    const first = await request(app).get(`/api/auth/youtube/connect?nonce=${nonce}`).redirects(0);
    expect(first.status).toBe(302);
    expect(first.headers["location"]).toContain("accounts.google.com");
    const second = await request(app).get(`/api/auth/youtube/connect?nonce=${nonce}`).redirects(0);
    expectErrorRedirect(second, "youtube", "flow_expired");
  });

  it("an unexpected error (nonce lookup throws) -> reason=provider_error, not 500", async () => {
    vi.mocked(flows.consumeConnectNonce).mockRejectedValueOnce(new Error("db down"));
    const res = await request(app).get("/api/auth/youtube/connect?nonce=whatever").redirects(0);
    expectErrorRedirect(res, "youtube", "provider_error");
  });

  it("an unknown platform path redirects instead of answering JSON", async () => {
    const res = await request(app).get("/api/auth/myspace/connect?nonce=x").redirects(0);
    expectErrorRedirect(res, null, "provider_error");
  });
});

describe("GET /auth/{p}/callback errors redirect", () => {
  for (const p of PLATFORMS) {
    it(`${p}: error=access_denied from the provider -> reason=access_denied`, async () => {
      const res = await request(app)
        .get(`/api/auth/${p}/callback?error=access_denied&error_description=The+user+denied+access&state=s`)
        .redirects(0);
      expectErrorRedirect(res, p, "access_denied");
    });

    it(`${p}: invalid state -> reason=flow_expired`, async () => {
      const res = await request(app).get(`/api/auth/${p}/callback?code=c&state=nope`).redirects(0);
      expectErrorRedirect(res, p, "flow_expired");
    });

    it(`${p}: missing state -> reason=flow_expired`, async () => {
      const res = await request(app).get(`/api/auth/${p}/callback?code=c`).redirects(0);
      expectErrorRedirect(res, p, "flow_expired");
    });

    it(`${p}: user demoted to viewer -> reason=forbidden`, async () => {
      const state = await obtainState(p);
      registerMembership("user-1", "ws-test-1", "viewer");
      const installed = installFetchMock({ routes: [] });
      const res = await request(app).get(`/api/auth/${p}/callback?code=c&state=${state}`).redirects(0);
      installed.restore();
      expectErrorRedirect(res, p, "forbidden");
      expect(installed.calls).toHaveLength(0);
      expect(captured.rows).toHaveLength(0);
    });

    it(`${p}: failed code exchange -> reason=provider_error`, async () => {
      const state = await obtainState(p);
      const installed = installFetchMock({
        routes: [{ match: () => true, respond: () => ({ status: 400, body: { error: "invalid_grant", error_description: "Bad Request" } }) }],
      });
      const res = await request(app).get(`/api/auth/${p}/callback?code=bad&state=${state}`).redirects(0);
      installed.restore();
      expectErrorRedirect(res, p, "provider_error");
      expect(captured.rows).toHaveLength(0);
    });

    it(`${p}: network error on code exchange -> reason=provider_error`, async () => {
      const state = await obtainState(p);
      const installed = installFetchMock({ routes: [] }); // every fetch throws
      const res = await request(app).get(`/api/auth/${p}/callback?code=c&state=${state}`).redirects(0);
      installed.restore();
      expectErrorRedirect(res, p, "provider_error");
    });

    it(`${p}: credentials removed between connect and callback -> reason=not_configured`, async () => {
      const state = await obtainState(p);
      stubNoCreds();
      const res = await request(app).get(`/api/auth/${p}/callback?code=c&state=${state}`).redirects(0);
      expectErrorRedirect(res, p, "not_configured");
    });
  }

  it("the same state used twice (page reload) -> second answer is reason=flow_expired, not 500", async () => {
    const state = await obtainState("youtube");
    const installed = installFetchMock({
      routes: [
        {
          match: (url) => url.includes("oauth2.googleapis.com/token"),
          respond: () => ({ body: { access_token: "a", refresh_token: "r", expires_in: 3600, scope: "s" } }),
        },
        { match: (url) => url.includes("youtube/v3/channels"), respond: () => ({ body: { items: [] } }) },
      ],
    });
    const first = await request(app).get(`/api/auth/youtube/callback?code=c&state=${state}`).redirects(0);
    const second = await request(app).get(`/api/auth/youtube/callback?code=c&state=${state}`).redirects(0);
    installed.restore();

    expect(first.status).toBe(302);
    const ok = new URL(first.headers["location"] as string);
    expect(ok.searchParams.get("oauth_status")).toBe("success");
    expect(ok.searchParams.get("platform")).toBe("youtube");
    expectErrorRedirect(second, "youtube", "flow_expired");
    expect(captured.rows).toHaveLength(1);
  });

  it("an unexpected error (state lookup throws) -> reason=provider_error, not 500", async () => {
    vi.mocked(flows.consumeOauthState).mockRejectedValueOnce(new Error("db down"));
    const res = await request(app).get("/api/auth/ga4/callback?code=c&state=s").redirects(0);
    expectErrorRedirect(res, "ga4", "provider_error");
  });

  it("an unknown platform callback redirects instead of answering JSON", async () => {
    const res = await request(app).get("/api/auth/myspace/callback?code=c&state=s").redirects(0);
    expectErrorRedirect(res, null, "provider_error");
  });
});

describe("POST /auth/connect-nonce failure", () => {
  it("answers a clean 500 JSON without a stack trace when the nonce cannot be stored", async () => {
    vi.mocked(flows.createConnectNonce).mockRejectedValueOnce(new Error("db down at /secret/path.ts:12"));
    const res = await asMember(app).post("/api/auth/connect-nonce");
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: "Internal server error" });
    expect(res.text).not.toContain("db down");
    expect(res.text).not.toContain("at ");
  });
});
