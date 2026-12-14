/**
 * Live-Postgres tests for the persistent OAuth flow store (`oauth_flows`).
 *
 * Runs in an isolated, throw-away schema (see `createLiveDb`); it only creates
 * its own user/workspace rows there and never touches `public`.
 * Skips automatically when no live DATABASE_URL is configured.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createLiveDb, isLiveDbAvailable, type LiveDbHandle } from "../../../utils/live-db.js";

const { dbRef } = vi.hoisted(() => ({
  dbRef: { current: null as LiveDbHandle["db"] | null },
}));

vi.mock("@workspace/db", async () => {
  const actual = await vi.importActual<typeof import("@workspace/db")>("@workspace/db");
  return new Proxy(actual, {
    get(target, key, receiver) {
      if (key === "db" && dbRef.current) return dbRef.current;
      return Reflect.get(target, key, receiver);
    },
  });
});

type FlowsModule = typeof import("../../../../src/services/oauthFlows.js");

const liveAvailable = await isLiveDbAvailable();

const USER = "flows-user-1";
const WS = "flows-ws-1";

describe.skipIf(!liveAvailable)("oauthFlows service — live Postgres", () => {
  let handle: LiveDbHandle;
  let flows: FlowsModule;

  beforeAll(async () => {
    process.env["TOKEN_SECRET"] = "0".repeat(64);
    handle = await createLiveDb();
    dbRef.current = handle.db;
    await handle.pool.query(
      "INSERT INTO users (id, email, nome, senha_hash) VALUES ($1, $2, $1, 'x')",
      [USER, `${USER}@example.com`],
    );
    await handle.pool.query("INSERT INTO workspaces (id, name, created_by) VALUES ($1, $1, $2)", [WS, USER]);
    flows = await import("../../../../src/services/oauthFlows.js");
  });

  beforeEach(async () => {
    await handle.pool.query("DELETE FROM oauth_flows");
  });

  afterAll(async () => {
    dbRef.current = null;
    await handle?.cleanup();
  });

  it("consumes a nonce exactly once", async () => {
    const nonce = await flows.createConnectNonce(USER, WS);
    expect(nonce.length).toBeGreaterThanOrEqual(32);
    expect(await flows.consumeConnectNonce(nonce)).toEqual({ userId: USER, workspaceId: WS });
    expect(await flows.consumeConnectNonce(nonce)).toBeNull();
  });

  it("stores the nonce with a 5-minute lifetime and the state with a 10-minute one", async () => {
    const nonce = await flows.createConnectNonce(USER, WS);
    const state = await flows.createOauthState("youtube", USER, WS);
    const { rows } = await handle.pool.query<{ id: string; kind: string; platform: string | null; secs: number }>(
      "SELECT id, kind, platform, EXTRACT(EPOCH FROM (expires_at - created_at))::float AS secs FROM oauth_flows",
    );
    const byId = new Map(rows.map((r) => [r.id, r]));
    expect(byId.get(nonce)).toMatchObject({ kind: "nonce", platform: null });
    expect(byId.get(state)).toMatchObject({ kind: "state", platform: "youtube" });
    expect(Math.round(byId.get(nonce)!.secs)).toBe(300);
    expect(Math.round(byId.get(state)!.secs)).toBe(600);
  });

  it("returns null for an expired nonce", async () => {
    const nonce = await flows.createConnectNonce(USER, WS);
    await handle.pool.query("UPDATE oauth_flows SET expires_at = now() - interval '1 second' WHERE id = $1", [nonce]);
    expect(await flows.consumeConnectNonce(nonce)).toBeNull();
  });

  it("does not accept a state as a nonce, nor a nonce as a state", async () => {
    const nonce = await flows.createConnectNonce(USER, WS);
    const state = await flows.createOauthState("youtube", USER, WS);
    expect(await flows.consumeConnectNonce(state)).toBeNull();
    expect(await flows.consumeOauthState(nonce, "youtube")).toBeNull();
  });

  it("returns null for a state presented with the wrong platform", async () => {
    const state = await flows.createOauthState("youtube", USER, WS);
    expect(await flows.consumeOauthState(state, "instagram")).toBeNull();
  });

  it("returns null for an unknown state", async () => {
    expect(await flows.consumeOauthState("does-not-exist", "youtube")).toBeNull();
  });

  it("still consumes a state after a simulated restart (module reload)", async () => {
    const state = await flows.createOauthState("tiktok", USER, WS);
    vi.resetModules();
    const reloaded: FlowsModule = await import("../../../../src/services/oauthFlows.js");
    expect(reloaded).not.toBe(flows);
    expect(await reloaded.consumeOauthState(state, "tiktok")).toEqual({
      userId: USER,
      workspaceId: WS,
      codeVerifier: null,
    });
  });

  it("stores the code verifier encrypted and returns it decrypted", async () => {
    const verifier = "v".repeat(20) + "-._~" + "A1".repeat(20);
    const state = await flows.createOauthState("youtube", USER, WS, { codeVerifier: verifier });
    const { rows } = await handle.pool.query<{ code_verifier: string }>(
      "SELECT code_verifier FROM oauth_flows WHERE id = $1",
      [state],
    );
    expect(rows[0]!.code_verifier).toBeTruthy();
    expect(rows[0]!.code_verifier).not.toBe(verifier);
    expect(await flows.consumeOauthState(state, "youtube")).toEqual({
      userId: USER,
      workspaceId: WS,
      codeVerifier: verifier,
    });
  });

  it("lets exactly one of two concurrent consumers win the same state", async () => {
    const state = await flows.createOauthState("youtube", USER, WS);
    const results = await Promise.all([
      flows.consumeOauthState(state, "youtube"),
      flows.consumeOauthState(state, "youtube"),
    ]);
    expect(results.filter((r) => r !== null)).toHaveLength(1);
  });

  it("deleteStaleOauthFlows removes rows expired or consumed over a day ago, and nothing else", async () => {
    const now = new Date();
    const insert = (id: string, expiresAt: string, consumedAt: string | null) =>
      handle.pool.query(
        `INSERT INTO oauth_flows (id, kind, platform, user_id, workspace_id, expires_at, consumed_at)
         VALUES ($1, 'state', 'youtube', $2, $3, ${expiresAt}, ${consumedAt ?? "NULL"})`,
        [id, USER, WS],
      );
    // kept
    await insert("live-unconsumed", "now() + interval '10 minutes'", null);
    await insert("expired-recently", "now() - interval '1 hour'", null);
    await insert("consumed-recently", "now() + interval '10 minutes'", "now() - interval '1 hour'");
    // deleted
    await insert("expired-2-days-ago", "now() - interval '2 days'", null);
    await insert("consumed-2-days-ago", "now() - interval '2 days' + interval '5 minutes'", "now() - interval '2 days'");

    const deleted = await flows.deleteStaleOauthFlows(now);
    expect(deleted).toBe(2);

    const { rows } = await handle.pool.query<{ id: string }>("SELECT id FROM oauth_flows ORDER BY id");
    expect(rows.map((r) => r.id)).toEqual(["consumed-recently", "expired-recently", "live-unconsumed"]);
  });

  it("deleteStaleOauthFlows measures the day from the given `now`", async () => {
    await handle.pool.query(
      `INSERT INTO oauth_flows (id, kind, platform, user_id, workspace_id, expires_at)
       VALUES ('expired-recently', 'state', 'youtube', $1, $2, now() - interval '1 hour')`,
      [USER, WS],
    );
    const inTwoDays = new Date(Date.now() + 2 * 24 * 3600 * 1000);
    expect(await flows.deleteStaleOauthFlows(inTwoDays)).toBe(1);
  });
});
