/**
 * Unit tests for the on-use token lifecycle (spec 5.2) and the Google refresher.
 * `fetch` is always mocked: these tests never reach Google.
 * The DB is a small in-memory fake that mimics the Drizzle chains used by
 * `getUsableToken` / `refreshTokenLocked` (select ... limit, transaction with
 * select ... for("update"), update ... set ... where ... returning).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { encryptToken, decryptToken } from "../../../src/utils/crypto.js";

type Row = Record<string, unknown>;

const store = vi.hoisted(() => ({
  row: null as Record<string, unknown> | null,
  updates: [] as Record<string, unknown>[],
}));

vi.mock("@workspace/db", async () => {
  const actual = await vi.importActual<typeof import("@workspace/db")>("@workspace/db");
  const selectChain = () => {
    const rows = () => (store.row ? [{ ...store.row }] : []);
    const chain: Record<string, unknown> = {};
    for (const m of ["from", "where", "limit", "for"]) chain[m] = () => chain;
    chain["then"] = (ok: (v: Row[]) => unknown, err: (e: unknown) => unknown) =>
      Promise.resolve(rows()).then(ok, err);
    return chain;
  };
  const update = () => ({
    set: (values: Row) => ({
      where: () => {
        store.updates.push(values);
        // SQL expressions (e.g. refresh_failures + 1) are not evaluated by the fake.
        const plain = Object.fromEntries(
          Object.entries(values).filter(([, v]) => !(v && typeof v === "object" && !(v instanceof Date))),
        );
        if (store.row) store.row = { ...store.row, ...plain };
        const result = Promise.resolve(undefined);
        return Object.assign(result, { returning: async () => (store.row ? [{ ...store.row }] : []) });
      },
    }),
  });
  const fakeDb = {
    select: selectChain,
    update,
    transaction: async (fn: (tx: unknown) => Promise<unknown>) =>
      fn({ select: selectChain, update, execute: async () => undefined }),
  };
  return { ...actual, db: fakeDb };
});

vi.mock("../../../src/services/oauthCredentials.js", () => ({
  getCreds: vi.fn(async () => ({ clientId: "cid", clientSecret: "csecret" })),
}));

const { getUsableToken, PermanentRefreshError, getRefresher, transientBackoffMs } = await import(
  "../../../src/services/tokenLifecycle.js"
);
const { makeGoogleRefresher, googleRefresher } = await import("../../../src/services/refreshers/google.js");

const NOW = new Date("2026-12-14T12:00:00Z");
const minutes = (n: number) => new Date(NOW.getTime() + n * 60_000);

function tokenRow(overrides: Row = {}): Row {
  return {
    id: 1,
    workspaceId: "ws-1",
    platform: "youtube",
    accountName: "Channel",
    accessToken: encryptToken("old-access"),
    refreshToken: encryptToken("old-refresh"),
    connected: true,
    expiresAt: minutes(60),
    scope: "openid",
    status: "active",
    statusReason: null,
    lastRefreshedAt: null,
    refreshFailures: 0,
    ...overrides,
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  store.row = null;
  store.updates = [];
  fetchMock = vi.fn(async () => jsonResponse({ access_token: "new-access", expires_in: 3599, scope: "openid" }));
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("getUsableToken — refresh margin (Google: 5 minutes)", () => {
  it("refreshes a token 4 minutes from expiry", async () => {
    store.row = tokenRow({ expiresAt: minutes(4) });
    const result = await getUsableToken("ws-1", "youtube", NOW);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result.kind).toBe("ok");
    if (result.kind !== "ok") throw new Error("unreachable");
    expect(decryptToken(result.token.accessToken)).toBe("new-access");
  });

  it("does not refresh a token 6 minutes from expiry", async () => {
    store.row = tokenRow({ expiresAt: minutes(6) });
    const result = await getUsableToken("ws-1", "youtube", NOW);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.kind).toBe("ok");
  });

  it("keeps the old refresh token when Google omits refresh_token (review point 1)", async () => {
    store.row = tokenRow({ expiresAt: minutes(1) });
    const result = await getUsableToken("ws-1", "youtube", NOW);
    expect(result.kind).toBe("ok");
    const set = store.updates.at(-1)!;
    expect(set).not.toHaveProperty("refreshToken");
    expect(set["status"]).toBe("active");
    expect(set["refreshFailures"]).toBe(0);
    if (result.kind !== "ok") throw new Error("unreachable");
    expect(decryptToken(result.token.refreshToken as string)).toBe("old-refresh");
  });

  it("stores the new refresh token encrypted when Google sends one", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ access_token: "a2", refresh_token: "r2", expires_in: 3599 }));
    store.row = tokenRow({ expiresAt: minutes(1) });
    await getUsableToken("ws-1", "youtube", NOW);
    const set = store.updates.at(-1)!;
    expect(set["refreshToken"]).not.toBe("r2");
    expect(decryptToken(set["refreshToken"] as string)).toBe("r2");
  });

  it("registers the same Google refresher for youtube and ga4", () => {
    expect(getRefresher("youtube")).toBe(googleRefresher);
    expect(getRefresher("ga4")).toBe(googleRefresher);
    expect(getRefresher("tiktok")).toBeUndefined();
    expect(googleRefresher.marginMs).toBe(5 * 60_000);
  });
});

describe("getUsableToken — transient backoff", () => {
  it("grows from 30s and caps at the 15-minute sweep interval", () => {
    expect(transientBackoffMs(0)).toBe(0);
    expect(transientBackoffMs(1)).toBe(30_000);
    expect(transientBackoffMs(2)).toBe(60_000);
    expect(transientBackoffMs(3)).toBe(120_000);
    expect(transientBackoffMs(20)).toBe(15 * 60_000);
  });

  it("does not call Google again right after a transient failure (token still valid → ok)", async () => {
    store.row = tokenRow({ expiresAt: minutes(2), refreshFailures: 1, updatedAt: new Date(NOW.getTime() - 10_000) });
    const result = await getUsableToken("ws-1", "youtube", NOW);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.kind).toBe("ok");
    expect(store.updates).toHaveLength(0);
  });

  it("answers needs_reconnect/expired without persisting when backing off on an expired token", async () => {
    store.row = tokenRow({ expiresAt: minutes(-1), refreshFailures: 1, updatedAt: new Date(NOW.getTime() - 10_000) });
    const result = await getUsableToken("ws-1", "youtube", NOW);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result).toEqual({ kind: "needs_reconnect", reason: "expired" });
    expect(store.updates).toHaveLength(0);
  });

  it("retries once the backoff window has passed", async () => {
    store.row = tokenRow({ expiresAt: minutes(2), refreshFailures: 1, updatedAt: new Date(NOW.getTime() - 31_000) });
    await getUsableToken("ws-1", "youtube", NOW);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("googleRefresher", () => {
  const plainToken = () => tokenRow({ accessToken: "old-access", refreshToken: "old-refresh" }) as never;
  const creds = { clientId: "cid", clientSecret: "csecret" };

  it("POSTs grant_type=refresh_token to Google's token endpoint", async () => {
    await googleRefresher.refresh(plainToken(), creds);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://oauth2.googleapis.com/token");
    expect(init.method).toBe("POST");
    const body = new URLSearchParams(String(init.body));
    expect(body.get("grant_type")).toBe("refresh_token");
    expect(body.get("refresh_token")).toBe("old-refresh");
    expect(body.get("client_id")).toBe("cid");
    expect(body.get("client_secret")).toBe("csecret");
  });

  it("omits refreshToken from the result when Google does not send one and computes expiresAt from expires_in", async () => {
    const before = Date.now();
    const result = await googleRefresher.refresh(plainToken(), creds);
    expect(result.accessToken).toBe("new-access");
    expect(result.refreshToken).toBeUndefined();
    const delta = result.expiresAt.getTime() - before;
    expect(delta).toBeGreaterThan(3590_000);
    expect(delta).toBeLessThan(3610_000);
  });

  it("throws PermanentRefreshError('revoked') on invalid_grant", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ error: "invalid_grant", error_description: "Token has been expired or revoked." }, 400));
    const err = await googleRefresher.refresh(plainToken(), creds).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PermanentRefreshError);
    expect((err as InstanceType<typeof PermanentRefreshError>).reason).toBe("revoked");
  });

  it("throws a plain (transient) error on 503", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ error: "backendError" }, 503));
    const err = await googleRefresher.refresh(plainToken(), creds).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err).not.toBeInstanceOf(PermanentRefreshError);
  });

  it("throws a plain (transient) error on timeout", async () => {
    fetchMock.mockImplementationOnce(
      (_url: string, init: RequestInit) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
        }),
    );
    const refresher = makeGoogleRefresher({ timeoutMs: 50 });
    const err = await refresher.refresh(plainToken(), creds).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err).not.toBeInstanceOf(PermanentRefreshError);
  });
});
