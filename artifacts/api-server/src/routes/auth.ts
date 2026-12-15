import { Router } from "express";
import { and, eq, sql } from "drizzle-orm";
import { db, tokensTable, type Token } from "@workspace/db";
import {
  ConnectYoutubeBody,
  ConnectInstagramBody,
  ConnectFacebookBody,
  DisconnectPlatformParams,
} from "@workspace/api-zod";
import { encryptToken, tryDecrypt } from "../utils/crypto.js";
import { HttpError } from "../utils/http.js";
import { revokeGoogleToken } from "../services/refreshers/google.js";
import { configuredPlatforms } from "../services/oauthCredentials.js";
import { YOUTUBE_ANALYTICS_SCOPE } from "../services/YouTubeProvider.js";
import { cacheDelByPattern, providerMetricsPrefix, wsKey } from "../services/RedisClient.js";
import { workspaceContext, requireRole } from "../middleware/workspace.js";
import { listWorkspaceTokens } from "../services/workspaceData.js";
import { getRefresher } from "../services/tokenLifecycle.js";

const REQUIRED_SCOPES: Record<string, string[]> = {
  youtube: [YOUTUBE_ANALYTICS_SCOPE],
};

function computeMissingScopes(platform: string, grantedScope: string | null | undefined): string[] {
  const required = REQUIRED_SCOPES[platform];
  if (!required || required.length === 0) return [];
  const granted = new Set((grantedScope ?? "").split(/\s+/).filter(Boolean));
  return required.filter((s) => !granted.has(s));
}

const router = Router();

function safeEncrypt(token: string): string {
  try {
    return encryptToken(token);
  } catch {
    return token;
  }
}

/** Drops every cached value derived from a platform's token inside one workspace (never other workspaces). */
async function invalidatePlatformCache(workspaceId: string, platform: string): Promise<void> {
  await Promise.all([
    cacheDelByPattern(wsKey(workspaceId, `${platform}:`)),
    cacheDelByPattern(wsKey(workspaceId, providerMetricsPrefix(platform))),
    cacheDelByPattern(wsKey(workspaceId, "dashboard:")),
    cacheDelByPattern(wsKey(workspaceId, "comparator:")),
  ]);
}

async function upsertConnectToken(
  workspaceId: string,
  platform: string,
  accountName: string,
  encryptedToken: string,
): Promise<void> {
  await db
    .insert(tokensTable)
    .values({ workspaceId, platform, accountName, accessToken: encryptedToken, connected: true })
    .onConflictDoUpdate({
      target: [tokensTable.workspaceId, tokensTable.platform],
      set: {
        accountName,
        accessToken: encryptedToken,
        refreshToken: null,
        expiresAt: null,
        connected: true,
        scope: null,
        // A fresh connect always heals the connection (spec 5.7).
        status: "active",
        statusReason: null,
        refreshFailures: 0,
        connectedAt: sql`now()`,
        updatedAt: sql`now()`,
      },
    });
}

async function validateYoutubeToken(token: string): Promise<void> {
  let response: Response;
  try {
    response = await fetch(
      "https://www.googleapis.com/youtube/v3/channels?part=id&mine=true",
      { headers: { Authorization: `Bearer ${token}` } }
    );
  } catch {
    throw { status: 502, message: "Unable to reach YouTube API" };
  }
  if (response.status === 401) {
    throw { status: 401, message: "Invalid access token" };
  }
  if (response.status === 403) {
    const body = await response.json().catch(() => ({})) as Record<string, unknown>;
    const errors = (body?.error as Record<string, unknown> | undefined)?.errors;
    const reason = Array.isArray(errors) && errors.length > 0
      ? (errors[0] as Record<string, unknown>)?.reason
      : undefined;
    const authReasons = new Set(["authError", "invalidCredentials", "required", "forbidden"]);
    if (typeof reason === "string" && authReasons.has(reason)) {
      throw { status: 401, message: "Invalid access token" };
    }
    throw { status: 502, message: "YouTube API returned an unexpected error" };
  }
  if (!response.ok) {
    throw { status: 502, message: "YouTube API returned an unexpected error" };
  }
}

async function validateInstagramToken(token: string): Promise<void> {
  let response: Response;
  try {
    response = await fetch(
      `https://graph.instagram.com/me?fields=id,username&access_token=${encodeURIComponent(token)}`
    );
  } catch {
    throw { status: 502, message: "Unable to reach Instagram API" };
  }
  if (response.status === 401 || response.status === 403) {
    throw { status: 401, message: "Invalid access token" };
  }
  if (!response.ok) {
    const body = await response.json().catch(() => ({})) as Record<string, unknown>;
    const err = body?.error as Record<string, unknown> | undefined;
    const code = typeof err?.code === "number" ? err.code : 0;
    if (code === 190 || code === 102) {
      throw { status: 401, message: "Invalid access token" };
    }
    throw { status: 502, message: "Instagram API returned an unexpected error" };
  }
}

async function validateFacebookToken(token: string): Promise<void> {
  let response: Response;
  try {
    response = await fetch(
      `https://graph.facebook.com/me?fields=id,name&access_token=${encodeURIComponent(token)}`
    );
  } catch {
    throw { status: 502, message: "Unable to reach Facebook API" };
  }
  if (response.status === 401 || response.status === 403) {
    throw { status: 401, message: "Invalid access token" };
  }
  if (!response.ok) {
    const body = await response.json().catch(() => ({})) as Record<string, unknown>;
    const err = body?.error as Record<string, unknown> | undefined;
    const code = typeof err?.code === "number" ? err.code : 0;
    if (code === 190 || code === 102) {
      throw { status: 401, message: "Invalid access token" };
    }
    throw { status: 502, message: "Facebook API returned an unexpected error" };
  }
}

function isValidationError(err: unknown): err is { status: number; message: string } {
  return (
    typeof err === "object" &&
    err !== null &&
    "status" in err &&
    "message" in err
  );
}

const STATUS_PLATFORMS = ["youtube", "instagram", "facebook", "tiktok", "twitter", "ga4", "threads"] as const;

type PlatformAuthStatus = {
  connected: boolean;
  configured: boolean;
  status: "active" | "needs_reconnect" | null;
  statusReason: string | null;
  accountName?: string;
  connectedAt?: Date;
  expiresAt?: Date | null;
  needsReconnect?: boolean;
  missingScopes?: string[];
};

router.get("/auth/status", workspaceContext, async (req, res) => {
  try {
    const [tokens, configured] = await Promise.all([
      listWorkspaceTokens(req.workspace!.id).then((rows) => rows.filter((t) => t.connected)),
      configuredPlatforms(STATUS_PLATFORMS),
    ]);

    const statusMap: Record<string, PlatformAuthStatus> = {};
    for (const p of STATUS_PLATFORMS) {
      statusMap[p] = { connected: false, configured: configured[p] ?? false, status: null, statusReason: null };
    }

    for (const token of tokens) {
      const missingScopes = computeMissingScopes(token.platform, token.scope);
      // Effective status, no network: an expired token on a platform with no
      // refresher can never be renewed, so it needs a reconnect even if no
      // data route has read (and persisted) it yet.
      const expiredWithoutRefresher =
        token.status !== "needs_reconnect" &&
        !!token.expiresAt &&
        token.expiresAt.getTime() < Date.now() &&
        !getRefresher(token.platform);
      const status = token.status === "needs_reconnect" || expiredWithoutRefresher ? "needs_reconnect" : "active";
      const statusReason = status === "needs_reconnect"
        ? (expiredWithoutRefresher ? "expired" : token.statusReason ?? "expired")
        : missingScopes.length > 0 ? "scope_missing" : null;
      statusMap[token.platform] = {
        connected: token.connected,
        configured: configured[token.platform] ?? false,
        status,
        statusReason,
        accountName: token.accountName,
        connectedAt: token.connectedAt,
        expiresAt: token.expiresAt,
        needsReconnect: status === "needs_reconnect" || missingScopes.length > 0,
        missingScopes,
      };
    }

    res.json(statusMap);
  } catch (err) {
    req.log.error({ err }, "Error fetching auth status");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.post("/auth/youtube/connect", workspaceContext, requireRole("editor"), async (req, res) => {
  const parsed = ConnectYoutubeBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid request body" });
    return;
  }
  const { accessToken, accountName } = parsed.data;

  try {
    await validateYoutubeToken(accessToken);
  } catch (err) {
    if (isValidationError(err)) {
      res.status(err.status).json({ error: err.message });
    } else {
      req.log.error({ err }, "Unexpected error validating YouTube token");
      res.status(502).json({ error: "Unable to validate token" });
    }
    return;
  }

  try {
    const encryptedToken = safeEncrypt(accessToken);

    await upsertConnectToken(req.workspace!.id, "youtube", accountName, encryptedToken);
    await invalidatePlatformCache(req.workspace!.id, "youtube");

    res.json({ success: true, platform: "youtube", accountName });
  } catch (err) {
    req.log.error({ err }, "Error connecting YouTube");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.post("/auth/instagram/connect", workspaceContext, requireRole("editor"), async (req, res) => {
  const parsed = ConnectInstagramBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid request body" });
    return;
  }
  const { accessToken, accountName } = parsed.data;

  try {
    await validateInstagramToken(accessToken);
  } catch (err) {
    if (isValidationError(err)) {
      res.status(err.status).json({ error: err.message });
    } else {
      req.log.error({ err }, "Unexpected error validating Instagram token");
      res.status(502).json({ error: "Unable to validate token" });
    }
    return;
  }

  try {
    const encryptedToken = safeEncrypt(accessToken);

    await upsertConnectToken(req.workspace!.id, "instagram", accountName, encryptedToken);
    await invalidatePlatformCache(req.workspace!.id, "instagram");

    res.json({ success: true, platform: "instagram", accountName });
  } catch (err) {
    req.log.error({ err }, "Error connecting Instagram");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.post("/auth/facebook/connect", workspaceContext, requireRole("editor"), async (req, res) => {
  const parsed = ConnectFacebookBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid request body" });
    return;
  }
  const { accessToken, accountName } = parsed.data;

  try {
    await validateFacebookToken(accessToken);
  } catch (err) {
    if (isValidationError(err)) {
      res.status(err.status).json({ error: err.message });
    } else {
      req.log.error({ err }, "Unexpected error validating Facebook token");
      res.status(502).json({ error: "Unable to validate token" });
    }
    return;
  }

  try {
    const encryptedToken = safeEncrypt(accessToken);

    await upsertConnectToken(req.workspace!.id, "facebook", accountName, encryptedToken);
    await invalidatePlatformCache(req.workspace!.id, "facebook");

    res.json({ success: true, platform: "facebook", accountName });
  } catch (err) {
    req.log.error({ err }, "Error connecting Facebook");
    res.status(500).json({ error: "Internal server error" });
  }
});

/** YouTube and GA4 share one Google grant: revoking it ends both (spec 5.7). */
const GOOGLE_SIBLING: Record<string, string> = { youtube: "ga4", ga4: "youtube" };

/**
 * Revokes the Google grant of a deleted row unless the sibling platform is
 * still connected in the same workspace. Never throws: a failed revoke is
 * logged (without the token) and the disconnect goes on.
 */
async function revokeIfLastGoogleConnection(
  log: { warn: (obj: object, msg: string) => void },
  workspaceId: string,
  row: Token,
): Promise<boolean> {
  const sibling = GOOGLE_SIBLING[row.platform];
  if (!sibling) return false;
  const logCtx = { platform: row.platform, workspaceId };
  try {
    const [siblingRow] = await db
      .select({ id: tokensTable.id })
      .from(tokensTable)
      .where(and(
        eq(tokensTable.workspaceId, workspaceId),
        eq(tokensTable.platform, sibling),
        eq(tokensTable.connected, true),
      ))
      .limit(1);
    if (siblingRow) return false;

    // Strict decryption (legacy plaintext rows are used as is): never send ciphertext to Google.
    const token = tryDecrypt(row.refreshToken || row.accessToken);
    if (token === null) {
      log.warn({ ...logCtx, reason: "decrypt_failed" }, "Google revoke skipped: stored token cannot be decrypted (check TOKEN_SECRET)");
      return false;
    }
    if (!token) return false;
    await revokeGoogleToken(token);
    return true;
  } catch (err) {
    const status = err instanceof HttpError ? err.status : undefined;
    const reason = err instanceof Error && err.name === "AbortError" ? "timeout" : err instanceof Error ? err.name : "unknown";
    log.warn({ ...logCtx, status, reason }, "Google revoke failed; disconnect continues");
    return false;
  }
}

router.post("/auth/:platform/disconnect", workspaceContext, requireRole("editor"), async (req, res) => {
  const parsed = DisconnectPlatformParams.safeParse(req.params);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid platform" });
    return;
  }
  const { platform } = parsed.data;

  try {
    const workspaceId = req.workspace!.id;
    const deleted = await db
      .delete(tokensTable)
      .where(and(eq(tokensTable.workspaceId, workspaceId), eq(tokensTable.platform, platform)))
      .returning();
    await invalidatePlatformCache(workspaceId, platform);
    // Works with any status: the row is gone before the (best-effort) revoke.
    const row = deleted[0];
    const revoked = row ? await revokeIfLastGoogleConnection(req.log, workspaceId, row) : false;
    res.json({ success: true, message: `${platform} disconnected successfully`, revoked });
  } catch (err) {
    req.log.error({ err }, "Error disconnecting platform");
    res.status(500).json({ error: "Internal server error" });
  }
});

export default router;
