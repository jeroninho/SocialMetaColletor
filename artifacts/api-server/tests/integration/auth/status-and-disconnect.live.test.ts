/**
 * GET /auth/status (configured / status / statusReason) and the safe
 * disconnect (Google revoke, spec 5.5 and 5.7) against a real Postgres.
 *
 * Runs in its own throw-away schema (see live-db.ts) and only creates rows
 * with a unique suffix; every provider call, including the revoke endpoint,
 * is mocked. Skips automatically when no live DATABASE_URL is configured.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { randomBytes } from "crypto";
import { installFetchMock } from "../../../src/test/fetchMock.js";
import { encryptToken } from "../../../src/utils/crypto.js";
import { bearerForUser } from "../../utils/auth-headers.js";
import { createLiveDb, isLiveDbAvailable, type LiveDbHandle } from "../../utils/live-db.js";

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

const liveAvailable = await isLiveDbAvailable();

const REVOKE_URL = "https://oauth2.googleapis.com/revoke";
const ENV_KEYS = [
  "YOUTUBE_CLIENT_ID", "YOUTUBE_CLIENT_SECRET",
  "INSTAGRAM_CLIENT_ID", "INSTAGRAM_CLIENT_SECRET",
  "FACEBOOK_CLIENT_ID", "FACEBOOK_CLIENT_SECRET",
  "TIKTOK_CLIENT_KEY", "TIKTOK_CLIENT_SECRET",
  "TWITTER_CLIENT_ID", "TWITTER_CLIENT_SECRET",
  "THREADS_CLIENT_ID", "THREADS_CLIENT_SECRET",
];

describe.skipIf(!liveAvailable)("auth status and safe disconnect — live Postgres", () => {
  let app: Express;
  let handle: LiveDbHandle;
  const sfx = randomBytes(4).toString("hex");
  const EDITOR = `t5-editor-${sfx}`;
  const VIEWER = `t5-viewer-${sfx}`;
  const WS = `t5-ws-${sfx}`;
  const OTHER_WS = `t5-ws-other-${sfx}`;

  const as = (userId: string, workspaceId = WS) =>
    request.agent(app).set("Authorization", bearerForUser({ sub: userId })).set("X-Workspace-Id", workspaceId);

  async function seedToken(platform: string, extra: Record<string, unknown> = {}, workspaceId = WS) {
    const { tokensTable } = await import("@workspace/db");
    await handle.db.insert(tokensTable).values({
      workspaceId,
      platform,
      accountName: `${platform}-acct`,
      accessToken: encryptToken(`${platform}-access-plain`),
      connected: true,
      ...extra,
    });
  }

  async function platformsIn(workspaceId = WS): Promise<string[]> {
    const { rows } = await handle.pool.query<{ platform: string }>(
      "SELECT platform FROM tokens WHERE workspace_id = $1 ORDER BY platform",
      [workspaceId],
    );
    return rows.map((r) => r.platform);
  }

  function revokeMock(status = 200) {
    return installFetchMock({
      routes: [{ match: (url) => url.startsWith(REVOKE_URL), respond: () => ({ status, body: {} }) }],
    });
  }

  beforeAll(async () => {
    process.env["TOKEN_SECRET"] = "0".repeat(64);
    handle = await createLiveDb({ tables: ["tokens"] });
    dbRef.current = handle.db;
    const { usersTable, workspacesTable, workspaceMembersTable } = await import("@workspace/db");
    await handle.db.insert(usersTable).values([
      { id: EDITOR, email: `${EDITOR}@example.com`, nome: "Editor", senhaHash: "x" },
      { id: VIEWER, email: `${VIEWER}@example.com`, nome: "Viewer", senhaHash: "x" },
    ]);
    await handle.db.insert(workspacesTable).values([
      { id: WS, name: "T5", createdBy: EDITOR },
      { id: OTHER_WS, name: "T5 other", createdBy: EDITOR },
    ]);
    await handle.db.insert(workspaceMembersTable).values([
      { workspaceId: WS, userId: EDITOR, role: "editor" },
      { workspaceId: WS, userId: VIEWER, role: "viewer" },
      { workspaceId: OTHER_WS, userId: EDITOR, role: "editor" },
    ]);
    const { buildTestApp } = await import("../../utils/test-app.js");
    app = await buildTestApp();
  });

  beforeEach(async () => {
    await handle.pool.query("DELETE FROM tokens WHERE workspace_id IN ($1, $2)", [WS, OTHER_WS]);
    await handle.pool.query("DELETE FROM oauth_credentials");
    // Empty strings override a loaded .env: no platform has credentials by default.
    for (const k of ENV_KEYS) vi.stubEnv(k, "");
  });

  afterAll(async () => {
    dbRef.current = null;
    await handle?.cleanup();
  });

  describe("GET /auth/status", () => {
    it("reports configured: false for every platform when there are no credentials", async () => {
      const res = await as(EDITOR).get("/api/auth/status");
      expect(res.status).toBe(200);
      for (const p of ["youtube", "instagram", "facebook", "tiktok", "twitter", "ga4", "threads"]) {
        expect(res.body[p]).toEqual({ connected: false, configured: false, status: null, statusReason: null });
      }
    });

    it("configured follows the panel or .env, and GA4 inherits YouTube's panel credentials", async () => {
      await handle.pool.query(
        "INSERT INTO oauth_credentials (platform, client_id, client_secret) VALUES ('youtube', $1, $2)",
        [encryptToken("panel-id"), encryptToken("panel-secret")],
      );
      vi.stubEnv("TIKTOK_CLIENT_KEY", "tk-env-id");
      vi.stubEnv("TIKTOK_CLIENT_SECRET", "tk-env-secret");
      vi.stubEnv("FACEBOOK_CLIENT_ID", "only-id"); // no secret: not configured

      const res = await as(EDITOR).get("/api/auth/status");
      expect(res.status).toBe(200);
      expect(res.body.youtube.configured).toBe(true);
      expect(res.body.ga4.configured).toBe(true);
      expect(res.body.tiktok.configured).toBe(true);
      expect(res.body.facebook.configured).toBe(false);
      expect(res.body.instagram.configured).toBe(false);
      // Never the credentials themselves.
      expect(res.text).not.toContain("panel-id");
      expect(res.text).not.toContain("tk-env");
    });

    it("shows status and statusReason; needsReconnect follows needs_reconnect or missing scopes", async () => {
      await seedToken("youtube", { status: "needs_reconnect", statusReason: "revoked", scope: "https://www.googleapis.com/auth/yt-analytics.readonly" });
      await seedToken("facebook", { status: "active" });
      await seedToken("ga4", { status: "active" });

      const res = await as(VIEWER).get("/api/auth/status");
      expect(res.status).toBe(200);
      expect(res.body.youtube).toMatchObject({
        connected: true,
        accountName: "youtube-acct",
        status: "needs_reconnect",
        statusReason: "revoked",
        needsReconnect: true,
        configured: false,
      });
      expect(res.body.facebook).toMatchObject({ connected: true, status: "active", statusReason: null, needsReconnect: false });
      expect(res.body.instagram).toEqual({ connected: false, configured: false, status: null, statusReason: null });
      expect(res.text).not.toContain("access-plain");
    });

    it("an expired token without a refresher (facebook) reports needs_reconnect/expired; Google stays active", async () => {
      const past = new Date(Date.now() - 3600_000);
      await seedToken("facebook", { status: "active", expiresAt: past });
      await seedToken("ga4", { status: "active", expiresAt: past, refreshToken: encryptToken("r") });
      const res = await as(EDITOR).get("/api/auth/status");
      expect(res.body.facebook).toMatchObject({ status: "needs_reconnect", statusReason: "expired", needsReconnect: true });
      expect(res.body.ga4).toMatchObject({ status: "active", statusReason: null });
    });

    it("an active YouTube token missing the analytics scope reports statusReason scope_missing", async () => {
      await seedToken("youtube", { status: "active", scope: "https://www.googleapis.com/auth/youtube.readonly" });
      const res = await as(EDITOR).get("/api/auth/status");
      expect(res.body.youtube).toMatchObject({
        status: "active",
        statusReason: "scope_missing",
        needsReconnect: true,
        missingScopes: ["https://www.googleapis.com/auth/yt-analytics.readonly"],
      });
    });
  });

  describe("POST /auth/{p}/disconnect", () => {
    it("youtube with ga4 connected in the same workspace: deletes the row, does not revoke", async () => {
      await seedToken("youtube", { refreshToken: encryptToken("yt-refresh-plain") });
      await seedToken("ga4", { refreshToken: encryptToken("ga4-refresh-plain") });
      const installed = revokeMock();
      const res = await as(EDITOR).post("/api/auth/youtube/disconnect");
      installed.restore();

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ success: true, revoked: false });
      expect(installed.calls).toHaveLength(0);
      expect(await platformsIn()).toEqual(["ga4"]);
    });

    it("youtube with ga4 not connected: revokes the refresh token (decrypted) and deletes the row", async () => {
      await seedToken("youtube", { refreshToken: encryptToken("yt-refresh-plain") });
      // A ga4 connection in ANOTHER workspace does not block the revoke.
      await seedToken("ga4", {}, OTHER_WS);
      const installed = revokeMock();
      const res = await as(EDITOR).post("/api/auth/youtube/disconnect");
      installed.restore();

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ success: true, revoked: true });
      expect(installed.calls).toHaveLength(1);
      const call = installed.calls[0]!;
      expect(call.url).toBe(REVOKE_URL);
      expect(call.init?.method).toBe("POST");
      expect(new URLSearchParams(String(call.init?.body)).get("token")).toBe("yt-refresh-plain");
      expect(call.url).not.toContain("plain");
      expect(await platformsIn()).toEqual([]);
      expect(await platformsIn(OTHER_WS)).toEqual(["ga4"]);
    });

    it("an undecryptable refresh token (wrong TOKEN_SECRET) skips the revoke (no ciphertext sent) and still deletes", async () => {
      process.env["TOKEN_SECRET"] = "1".repeat(64);
      const otherKeyCiphertext = encryptToken("yt-refresh-plain");
      process.env["TOKEN_SECRET"] = "0".repeat(64);
      await seedToken("youtube", { refreshToken: otherKeyCiphertext });
      const installed = revokeMock();
      const res = await as(EDITOR).post("/api/auth/youtube/disconnect");
      installed.restore();

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ success: true, revoked: false });
      expect(installed.calls).toHaveLength(0);
      expect(await platformsIn()).toEqual([]);
    });

    it("a legacy plaintext refresh token is revoked as is", async () => {
      await seedToken("youtube", { refreshToken: "1//legacy-plain-refresh" });
      const installed = revokeMock();
      const res = await as(EDITOR).post("/api/auth/youtube/disconnect");
      installed.restore();

      expect(res.body).toMatchObject({ success: true, revoked: true });
      expect(new URLSearchParams(String(installed.calls[0]!.init?.body)).get("token")).toBe("1//legacy-plain-refresh");
    });

    it("ga4 with youtube connected=false counts as not connected and revokes the access token when there is no refresh token", async () => {
      await seedToken("ga4");
      await seedToken("youtube", { connected: false });
      const installed = revokeMock();
      const res = await as(EDITOR).post("/api/auth/ga4/disconnect");
      installed.restore();

      expect(res.body).toMatchObject({ success: true, revoked: true });
      expect(new URLSearchParams(String(installed.calls[0]!.init?.body)).get("token")).toBe("ga4-access-plain");
      expect(await platformsIn()).toEqual(["youtube"]);
    });

    it("a needs_reconnect connection whose revoke answers 500 is still deleted, with 200 (attention point 5)", async () => {
      await seedToken("youtube", { status: "needs_reconnect", statusReason: "revoked", refreshToken: encryptToken("dead-refresh") });
      const installed = revokeMock(500);
      const res = await as(EDITOR).post("/api/auth/youtube/disconnect");
      installed.restore();

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ success: true, revoked: false });
      expect(installed.calls).toHaveLength(1);
      expect(await platformsIn()).toEqual([]);
    });

    it("a revoke that throws (network) still deletes the row, with 200", async () => {
      await seedToken("youtube");
      const installed = installFetchMock({ routes: [] }); // every fetch throws
      const res = await as(EDITOR).post("/api/auth/youtube/disconnect");
      installed.restore();

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ success: true, revoked: false });
      expect(await platformsIn()).toEqual([]);
    });

    it("non-Google platforms are deleted without any revoke call", async () => {
      await seedToken("facebook");
      const installed = revokeMock();
      const res = await as(EDITOR).post("/api/auth/facebook/disconnect");
      installed.restore();

      expect(res.body).toMatchObject({ success: true, revoked: false });
      expect(installed.calls).toHaveLength(0);
      expect(await platformsIn()).toEqual([]);
    });

    it("disconnecting a platform with no row succeeds without revoking", async () => {
      const installed = revokeMock();
      const res = await as(EDITOR).post("/api/auth/youtube/disconnect");
      installed.restore();
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ success: true, revoked: false });
      expect(installed.calls).toHaveLength(0);
    });

    it("a viewer gets 403 and nothing is deleted or revoked", async () => {
      await seedToken("youtube");
      const installed = revokeMock();
      const res = await as(VIEWER).post("/api/auth/youtube/disconnect");
      installed.restore();

      expect(res.status).toBe(403);
      expect(installed.calls).toHaveLength(0);
      expect(await platformsIn()).toEqual(["youtube"]);
    });
  });
});
