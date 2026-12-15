import { Router, type Request, type Response as ExpressResponse } from "express";
import { sql } from "drizzle-orm";
import { db, tokensTable } from "@workspace/db";
import { safeEncrypt } from "../utils/crypto.js";
import { getCreds } from "../services/oauthCredentials.js";
import { createPkcePair } from "../utils/pkce.js";
import {
  createConnectNonce,
  consumeConnectNonce,
  createOauthState,
  consumeOauthState,
} from "../services/oauthFlows.js";
import { cached, cacheDelByPattern, wsKey } from "../services/RedisClient.js";
import { workspaceContext, requireRole } from "../middleware/workspace.js";
import { getMembershipRole, roleAtLeast } from "../services/membership.js";
import { getBaseUrl } from "../utils/base-url.js";
import { errorFields } from "../utils/errorFields.js";

type TokenUpsertValues = {
  platform: string;
  accountName: string;
  accessToken: string;
  refreshToken: string | null;
  expiresAt: Date | null;
  connected: boolean;
  scope: string | null;
};

async function upsertToken(workspaceId: string, values: TokenUpsertValues): Promise<void> {
  await db
    .insert(tokensTable)
    .values({ ...values, workspaceId })
    .onConflictDoUpdate({
      target: [tokensTable.workspaceId, tokensTable.platform],
      set: {
        accountName: values.accountName,
        accessToken: values.accessToken,
        // Google omits refresh_token on a reconnect it already granted: keep the stored one.
        refreshToken: sql`COALESCE(excluded.refresh_token, ${tokensTable.refreshToken})`,
        expiresAt: values.expiresAt,
        connected: values.connected,
        scope: values.scope,
        // A fresh connect always heals the connection (spec 5.7).
        status: "active",
        statusReason: null,
        refreshFailures: 0,
        connectedAt: sql`now()`,
        updatedAt: sql`now()`,
      },
    });
}

async function isConfigured(platform: string): Promise<boolean> {
  return (await getCreds(platform)) !== null;
}

const router = Router();

/** Platforms with an OAuth redirect flow (`GET /auth/{p}/connect` and `/callback`). */
const OAUTH_PLATFORMS = ["youtube", "instagram", "facebook", "tiktok", "twitter", "ga4", "threads"] as const;
type OAuthPlatform = (typeof OAUTH_PLATFORMS)[number];

/**
 * Reason codes of a failed login flow (spec 5.4). Only the code travels in the
 * redirect; the front translates it. Provider text never reaches the URL.
 */
export type OAuthFlowReason = "flow_expired" | "not_configured" | "access_denied" | "forbidden" | "provider_error";

/** Thrown inside a connect/callback handler to end the flow with a reason. */
class OAuthFlowError extends Error {
  constructor(readonly reason: OAuthFlowReason) {
    super(`oauth flow failed: ${reason}`);
    this.name = "OAuthFlowError";
  }
}

type RouteRequest = Request;
type RouteResponse = ExpressResponse;

function getCallbackUrl(platform: string): string {
  return `${getBaseUrl()}/api/auth/${platform}/callback`;
}

/** `/connections?oauth_status=…&platform=…[&reason=…]` on the frontend origin. */
function redirectToFrontend(
  res: RouteResponse,
  status: "success" | "error",
  platform: string | null,
  reason?: OAuthFlowReason,
) {
  const url = new URL(`${getBaseUrl()}/connections`);
  url.searchParams.set("oauth_status", status);
  if (platform) url.searchParams.set("platform", platform);
  if (reason) url.searchParams.set("reason", reason);
  res.redirect(url.toString());
}

/**
 * Wraps a connect/callback handler: any failure, expected (`OAuthFlowError`)
 * or not (DB down, bug), ends in a redirect to the frontend with a reason
 * code, never in a JSON/500 answer.
 */
function oauthFlowRoute(
  platform: string | null,
  handler: (req: RouteRequest, res: RouteResponse) => Promise<void>,
) {
  return async (req: RouteRequest, res: RouteResponse) => {
    try {
      await handler(req, res);
    } catch (err) {
      const reason = err instanceof OAuthFlowError ? err.reason : "provider_error";
      if (!(err instanceof OAuthFlowError)) {
        req.log.error({ platform, ...errorFields(err) }, "Unexpected error in OAuth flow");
      }
      if (res.headersSent) return;
      try {
        redirectToFrontend(res, "error", platform, reason);
      } catch {
        // Only reachable with an invalid APP_BASE_URL: still no JSON.
        res.status(500).type("text/plain").send("OAuth flow failed.");
      }
    }
  };
}

/** Consumes the connect nonce and loads the app credentials (spec 5.4 errors). */
async function beginConnect(req: RouteRequest, platform: OAuthPlatform) {
  const nonce = typeof req.query["nonce"] === "string" ? req.query["nonce"] : null;
  const nonceCtx = nonce ? await consumeConnectNonce(nonce) : null;
  if (!nonceCtx) throw new OAuthFlowError("flow_expired");
  const creds = await getCreds(platform);
  if (!creds) throw new OAuthFlowError("not_configured");
  return { ...nonceCtx, creds };
}

/**
 * Common start of every callback: provider error, single-use state (with its
 * PKCE verifier when required), role re-check and credentials.
 */
async function beginCallback(req: RouteRequest, platform: OAuthPlatform, opts: { pkce?: boolean } = {}) {
  const q = req.query as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === "string" && v.length > 0 ? v : null);
  const providerError = str(q["error"]);
  if (providerError) {
    throw new OAuthFlowError(providerError === "access_denied" ? "access_denied" : "provider_error");
  }

  const state = str(q["state"]);
  const stateResult = state ? await consumeOauthState(state, platform) : null;
  if (!stateResult) throw new OAuthFlowError("flow_expired");
  if (opts.pkce && !stateResult.codeVerifier) throw new OAuthFlowError("flow_expired");

  const code = str(q["code"]);
  if (!code) throw new OAuthFlowError("provider_error");

  await assertCanConnect(stateResult.userId, stateResult.workspaceId);

  const creds = await getCreds(platform);
  if (!creds) throw new OAuthFlowError("not_configured");

  return { ...stateResult, code, creds, codeVerifier: stateResult.codeVerifier ?? "" };
}

/**
 * Callbacks arrive from the provider without a session, so the role is
 * re-checked here: the user may have been demoted/removed since the connect.
 */
async function assertCanConnect(userId: string, workspaceId: string): Promise<void> {
  const role = await getMembershipRole(userId, workspaceId);
  if (!role || !roleAtLeast(role, "editor")) throw new OAuthFlowError("forbidden");
}

/** Reads the token endpoint answer; any non-2xx or missing access token is a provider error. */
async function readTokenResponse(tokenRes: Response): Promise<Record<string, unknown> & { access_token: string }> {
  if (!tokenRes.ok) throw new OAuthFlowError("provider_error");
  const data = (await tokenRes.json().catch(() => null)) as Record<string, unknown> | null;
  if (!data || typeof data.access_token !== "string" || data.access_token.length === 0) {
    throw new OAuthFlowError("provider_error");
  }
  return data as Record<string, unknown> & { access_token: string };
}

/** Default bounds of the callback's provider calls (env overrides exist for tests). */
const EXCHANGE_TIMEOUT_MS = 10_000;
const PROFILE_TIMEOUT_MS = 5_000;

function timeoutFromEnv(key: string, fallback: number): number {
  const raw = Number(process.env[key]);
  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : fallback;
}

/**
 * `fetch` bounded by `ms`, body included: the request is aborted and the
 * promise rejects at the deadline even if the underlying fetch ignores the
 * abort signal. The body is buffered before the deadline and handed back in
 * a new `Response`, so callers can still use `.ok` and `.json()`.
 */
async function fetchWithTimeout(input: string, init: RequestInit | undefined, ms: number): Promise<Response> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error(`provider call timed out after ${ms}ms`));
    }, ms);
  });
  const call = (async () => {
    const res = await fetch(input, { ...init, signal: controller.signal });
    const body = await res.text();
    const nullBody = res.status === 204 || res.status === 205 || res.status === 304;
    return new Response(nullBody ? null : body, { status: res.status, headers: res.headers });
  })();
  call.catch(() => undefined); // the deadline may win; never leave an unhandled rejection
  try {
    return await Promise.race([call, deadline]);
  } finally {
    clearTimeout(timer);
  }
}

/** Code exchange: network failures and timeouts (10s) are provider errors too. */
async function exchange(input: string, init?: RequestInit): Promise<Response> {
  try {
    return await fetchWithTimeout(input, init, timeoutFromEnv("OAUTH_EXCHANGE_TIMEOUT_MS", EXCHANGE_TIMEOUT_MS));
  } catch {
    throw new OAuthFlowError("provider_error");
  }
}

/**
 * Best-effort calls after the exchange (profile name, long-lived token): 5s.
 * Callers keep their fallback (default account name, short-lived token) when it throws.
 */
function fetchAux(input: string, init?: RequestInit): Promise<Response> {
  return fetchWithTimeout(input, init, timeoutFromEnv("OAUTH_PROFILE_TIMEOUT_MS", PROFILE_TIMEOUT_MS));
}

async function invalidateWorkspaceCache(workspaceId: string): Promise<void> {
  await cacheDelByPattern(wsKey(workspaceId, ""));
}

router.post("/auth/connect-nonce", workspaceContext, requireRole("editor"), async (req, res) => {
  // A JSON fetch from the app (not a navigation): a clean 500, no stack trace.
  try {
    const nonce = await createConnectNonce(req.user!.sub, req.workspace!.id);
    res.json({ nonce });
  } catch (err) {
    req.log.error({ ...errorFields(err) }, "Failed to create connect nonce");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.get("/auth/config", async (_req, res) => {
  let hit = false;
  const base = getBaseUrl();
  const payload = await cached(
    `auth:config:${base}`,
    3600,
    async () => {
      const platforms = ["youtube", "instagram", "facebook", "tiktok", "twitter", "ga4", "threads"] as const;
      const entries = await Promise.all(
        platforms.map(async (p) => [p, {
          callbackUrl: `${base}/api/auth/${p}/callback`,
          configured: await isConfigured(p),
        }] as const)
      );
      return Object.fromEntries(entries);
    },
    { onHit: () => { hit = true; } },
  );
  res.setHeader("X-Cache", hit ? "HIT" : "MISS");
  res.json(payload);
});

// ─── YOUTUBE ────────────────────────────────────────────────────────────────

router.get("/auth/youtube/connect", oauthFlowRoute("youtube", async (req, res) => {
  const { userId, workspaceId, creds } = await beginConnect(req, "youtube");
  const pkce = createPkcePair();
  const state = await createOauthState("youtube", userId, workspaceId, { codeVerifier: pkce.verifier });
  const scopes = [
    "https://www.googleapis.com/auth/youtube.readonly",
    "https://www.googleapis.com/auth/yt-analytics.readonly",
    "https://www.googleapis.com/auth/userinfo.profile",
  ];

  const url = "https://accounts.google.com/o/oauth2/v2/auth"
    + "?client_id=" + encodeURIComponent(creds.clientId)
    + "&redirect_uri=" + encodeURIComponent(getCallbackUrl("youtube"))
    + "&response_type=code"
    + "&scope=" + encodeURIComponent(scopes.join(" "))
    + "&state=" + encodeURIComponent(state)
    + "&code_challenge=" + encodeURIComponent(pkce.challenge)
    + "&code_challenge_method=S256"
    + "&access_type=offline"
    + "&prompt=consent";

  res.redirect(url);
}));

router.get("/auth/youtube/callback", oauthFlowRoute("youtube", async (req, res) => {
  const { code, creds, codeVerifier, workspaceId } = await beginCallback(req, "youtube", { pkce: true });

  const tokenData = await readTokenResponse(await exchange("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: creds.clientId,
      client_secret: creds.clientSecret,
      redirect_uri: getCallbackUrl("youtube"),
      grant_type: "authorization_code",
      code_verifier: codeVerifier,
    }),
  }));
  const accessToken = tokenData.access_token;
  const refreshToken = tokenData.refresh_token as string | undefined;
  const expiresIn = tokenData.expires_in as number | undefined;
  const grantedScope = tokenData.scope as string | undefined;

  let accountName = "YouTube Account";
  try {
    const channelRes = await fetchAux(
      "https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true",
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );
    if (channelRes.ok) {
      const channelData = await channelRes.json() as Record<string, unknown>;
      const items = channelData.items as Array<{ snippet?: { title?: string } }> | undefined;
      accountName = items?.[0]?.snippet?.title ?? "YouTube Account";
    }
  } catch {
    // use default name
  }

  // upsertToken also resets status=active, statusReason=null, refreshFailures=0.
  await upsertToken(workspaceId, {
    platform: "youtube",
    accountName,
    accessToken: safeEncrypt(accessToken),
    refreshToken: refreshToken ? safeEncrypt(refreshToken) : null,
    expiresAt: expiresIn ? new Date(Date.now() + expiresIn * 1000) : null,
    connected: true,
    scope: grantedScope ?? null,
  });

  await invalidateWorkspaceCache(workspaceId);
  redirectToFrontend(res, "success", "youtube");
}));

// ─── INSTAGRAM ──────────────────────────────────────────────────────────────

router.get("/auth/instagram/connect", oauthFlowRoute("instagram", async (req, res) => {
  const { userId, workspaceId, creds } = await beginConnect(req, "instagram");
  const state = await createOauthState("instagram", userId, workspaceId);
  const params = new URLSearchParams({
    client_id: creds.clientId,
    redirect_uri: getCallbackUrl("instagram"),
    response_type: "code",
    scope: "user_profile,user_media",
    state,
  });
  res.redirect(`https://api.instagram.com/oauth/authorize?${params}`);
}));

router.get("/auth/instagram/callback", oauthFlowRoute("instagram", async (req, res) => {
  const { code, creds, workspaceId } = await beginCallback(req, "instagram");
  const { clientId, clientSecret } = creds;

  const body = new FormData();
  body.append("client_id", clientId);
  body.append("client_secret", clientSecret);
  body.append("grant_type", "authorization_code");
  body.append("redirect_uri", getCallbackUrl("instagram"));
  body.append("code", code);
  const tokenData = await readTokenResponse(
    await exchange("https://api.instagram.com/oauth/access_token", { method: "POST", body }),
  );
  const shortLivedToken = tokenData.access_token;

  let accessToken = shortLivedToken;
  let expiresIn: number | undefined;
  try {
    const longLivedRes = await fetchAux(
      `https://graph.instagram.com/access_token?grant_type=ig_exchange_token&client_secret=${encodeURIComponent(clientSecret)}&access_token=${encodeURIComponent(shortLivedToken)}`
    );
    if (longLivedRes.ok) {
      const data = await longLivedRes.json() as Record<string, unknown>;
      accessToken = (data.access_token as string) ?? shortLivedToken;
      expiresIn = data.expires_in as number | undefined;
    }
  } catch {
    // use short-lived token
  }

  let accountName = "Instagram Account";
  try {
    const profileRes = await fetchAux(
      `https://graph.instagram.com/me?fields=id,username&access_token=${encodeURIComponent(accessToken)}`
    );
    if (profileRes.ok) {
      const profile = await profileRes.json() as Record<string, unknown>;
      accountName = (profile.username as string) ?? "Instagram Account";
    }
  } catch {
    // use default
  }

  await upsertToken(workspaceId, {
    platform: "instagram",
    accountName,
    accessToken: safeEncrypt(accessToken),
    refreshToken: null,
    expiresAt: expiresIn ? new Date(Date.now() + expiresIn * 1000) : null,
    connected: true,
    scope: "user_profile,user_media",
  });

  await invalidateWorkspaceCache(workspaceId);
  redirectToFrontend(res, "success", "instagram");
}));

// ─── FACEBOOK ───────────────────────────────────────────────────────────────

router.get("/auth/facebook/connect", oauthFlowRoute("facebook", async (req, res) => {
  const { userId, workspaceId, creds } = await beginConnect(req, "facebook");
  const state = await createOauthState("facebook", userId, workspaceId);
  const params = new URLSearchParams({
    client_id: creds.clientId,
    redirect_uri: getCallbackUrl("facebook"),
    response_type: "code",
    scope: "public_profile,pages_show_list,pages_read_engagement",
    state,
  });
  res.redirect(`https://www.facebook.com/v18.0/dialog/oauth?${params}`);
}));

router.get("/auth/facebook/callback", oauthFlowRoute("facebook", async (req, res) => {
  const { code, creds, workspaceId } = await beginCallback(req, "facebook");
  const { clientId, clientSecret } = creds;

  const params = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    redirect_uri: getCallbackUrl("facebook"),
    code,
  });
  const tokenData = await readTokenResponse(
    await exchange(`https://graph.facebook.com/v18.0/oauth/access_token?${params}`),
  );
  const accessToken = tokenData.access_token;
  let expiresIn = tokenData.expires_in as number | undefined;

  let longLivedToken = accessToken;
  try {
    const llParams = new URLSearchParams({
      grant_type: "fb_exchange_token",
      client_id: clientId,
      client_secret: clientSecret,
      fb_exchange_token: accessToken,
    });
    const llRes = await fetchAux(`https://graph.facebook.com/v18.0/oauth/access_token?${llParams}`);
    if (llRes.ok) {
      const llData = await llRes.json() as Record<string, unknown>;
      longLivedToken = (llData.access_token as string) ?? accessToken;
      expiresIn = (llData.expires_in as number) ?? expiresIn;
    }
  } catch {
    // use short-lived token
  }

  let accountName = "Facebook Account";
  try {
    const profileRes = await fetchAux(
      `https://graph.facebook.com/me?fields=id,name&access_token=${encodeURIComponent(longLivedToken)}`
    );
    if (profileRes.ok) {
      const profile = await profileRes.json() as Record<string, unknown>;
      accountName = (profile.name as string) ?? "Facebook Account";
    }
  } catch {
    // use default
  }

  await upsertToken(workspaceId, {
    platform: "facebook",
    accountName,
    accessToken: safeEncrypt(longLivedToken),
    refreshToken: null,
    expiresAt: expiresIn ? new Date(Date.now() + expiresIn * 1000) : null,
    connected: true,
    scope: "public_profile,pages_show_list,pages_read_engagement",
  });

  await invalidateWorkspaceCache(workspaceId);
  redirectToFrontend(res, "success", "facebook");
}));

// ─── TIKTOK ─────────────────────────────────────────────────────────────────

router.get("/auth/tiktok/connect", oauthFlowRoute("tiktok", async (req, res) => {
  const { userId, workspaceId, creds } = await beginConnect(req, "tiktok");
  const state = await createOauthState("tiktok", userId, workspaceId);
  const scopes = ["user.info.basic", "video.list"];

  const url = "https://www.tiktok.com/v2/auth/authorize/"
    + "?client_key=" + encodeURIComponent(creds.clientId)
    + "&redirect_uri=" + encodeURIComponent(getCallbackUrl("tiktok"))
    + "&response_type=code"
    + "&scope=" + encodeURIComponent(scopes.join(","))
    + "&state=" + encodeURIComponent(state);

  res.redirect(url);
}));

router.get("/auth/tiktok/callback", oauthFlowRoute("tiktok", async (req, res) => {
  const { code, creds, workspaceId } = await beginCallback(req, "tiktok");

  const tokenData = await readTokenResponse(await exchange("https://open.tiktokapis.com/v2/oauth/token/", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_key: creds.clientId,
      client_secret: creds.clientSecret,
      code,
      grant_type: "authorization_code",
      redirect_uri: getCallbackUrl("tiktok"),
    }),
  }));
  const accessToken = tokenData.access_token;
  const refreshToken = tokenData.refresh_token as string | undefined;
  const expiresIn = tokenData.expires_in as number | undefined;
  const grantedScope = typeof tokenData.scope === "string" && tokenData.scope.length > 0
    ? tokenData.scope
    : "user.info.basic,video.list";

  let accountName = "TikTok Account";
  try {
    const profileRes = await fetchAux("https://open.tiktokapis.com/v2/user/info/?fields=display_name,username", {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (profileRes.ok) {
      const profileData = await profileRes.json() as { data?: { user?: { display_name?: string; username?: string } } };
      accountName = profileData?.data?.user?.display_name ?? profileData?.data?.user?.username ?? "TikTok Account";
    }
  } catch {
    // use default
  }

  await upsertToken(workspaceId, {
    platform: "tiktok",
    accountName,
    accessToken: safeEncrypt(accessToken),
    refreshToken: refreshToken ? safeEncrypt(refreshToken) : null,
    expiresAt: expiresIn ? new Date(Date.now() + expiresIn * 1000) : null,
    connected: true,
    scope: grantedScope,
  });

  await invalidateWorkspaceCache(workspaceId);
  redirectToFrontend(res, "success", "tiktok");
}));

// ─── TWITTER (X) ────────────────────────────────────────────────────────────

router.get("/auth/twitter/connect", oauthFlowRoute("twitter", async (req, res) => {
  const { userId, workspaceId, creds } = await beginConnect(req, "twitter");
  const pkce = createPkcePair();
  const state = await createOauthState("twitter", userId, workspaceId, { codeVerifier: pkce.verifier });
  const scopes = ["tweet.read", "users.read", "offline.access"];

  const url = "https://twitter.com/i/oauth2/authorize"
    + "?client_id=" + encodeURIComponent(creds.clientId)
    + "&redirect_uri=" + encodeURIComponent(getCallbackUrl("twitter"))
    + "&response_type=code"
    + "&scope=" + encodeURIComponent(scopes.join(" "))
    + "&state=" + encodeURIComponent(state)
    + "&code_challenge=" + encodeURIComponent(pkce.challenge)
    + "&code_challenge_method=S256";

  res.redirect(url);
}));

router.get("/auth/twitter/callback", oauthFlowRoute("twitter", async (req, res) => {
  const { code, creds, codeVerifier, workspaceId } = await beginCallback(req, "twitter", { pkce: true });
  const { clientId, clientSecret } = creds;

  const basicAuth = Buffer.from(`${clientId}:${clientSecret}`).toString("base64");
  const tokenData = await readTokenResponse(await exchange("https://api.twitter.com/2/oauth2/token", {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Authorization: `Basic ${basicAuth}`,
    },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      redirect_uri: getCallbackUrl("twitter"),
      grant_type: "authorization_code",
      code_verifier: codeVerifier,
    }),
  }));
  const accessToken = tokenData.access_token;
  const refreshToken = tokenData.refresh_token as string | undefined;
  const expiresIn = tokenData.expires_in as number | undefined;
  const grantedScope = typeof tokenData.scope === "string" && tokenData.scope.length > 0
    ? tokenData.scope.split(/\s+/).join(",")
    : "tweet.read,users.read,offline.access";

  let accountName = "Twitter Account";
  try {
    const profileRes = await fetchAux("https://api.twitter.com/2/users/me", {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (profileRes.ok) {
      const profileData = await profileRes.json() as { data?: { name?: string; username?: string } };
      accountName = profileData?.data?.name ?? profileData?.data?.username ?? "Twitter Account";
    }
  } catch {
    // use default
  }

  await upsertToken(workspaceId, {
    platform: "twitter",
    accountName,
    accessToken: safeEncrypt(accessToken),
    refreshToken: refreshToken ? safeEncrypt(refreshToken) : null,
    expiresAt: expiresIn ? new Date(Date.now() + expiresIn * 1000) : null,
    connected: true,
    scope: grantedScope,
  });

  await invalidateWorkspaceCache(workspaceId);
  redirectToFrontend(res, "success", "twitter");
}));

// ─── GOOGLE ANALYTICS 4 ─────────────────────────────────────────────────────

router.get("/auth/ga4/connect", oauthFlowRoute("ga4", async (req, res) => {
  const { userId, workspaceId, creds } = await beginConnect(req, "ga4");
  const pkce = createPkcePair();
  const state = await createOauthState("ga4", userId, workspaceId, { codeVerifier: pkce.verifier });
  const scopes = [
    "https://www.googleapis.com/auth/analytics.readonly",
    "https://www.googleapis.com/auth/userinfo.profile",
  ];

  const url = "https://accounts.google.com/o/oauth2/v2/auth"
    + "?client_id=" + encodeURIComponent(creds.clientId)
    + "&redirect_uri=" + encodeURIComponent(getCallbackUrl("ga4"))
    + "&response_type=code"
    + "&scope=" + encodeURIComponent(scopes.join(" "))
    + "&state=" + encodeURIComponent(state)
    + "&code_challenge=" + encodeURIComponent(pkce.challenge)
    + "&code_challenge_method=S256"
    + "&access_type=offline"
    + "&prompt=consent";

  res.redirect(url);
}));

router.get("/auth/ga4/callback", oauthFlowRoute("ga4", async (req, res) => {
  const { code, creds, codeVerifier, workspaceId } = await beginCallback(req, "ga4", { pkce: true });

  const tokenData = await readTokenResponse(await exchange("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: creds.clientId,
      client_secret: creds.clientSecret,
      redirect_uri: getCallbackUrl("ga4"),
      grant_type: "authorization_code",
      code_verifier: codeVerifier,
    }),
  }));
  const accessToken = tokenData.access_token;
  const refreshToken = tokenData.refresh_token as string | undefined;
  const expiresIn = tokenData.expires_in as number | undefined;
  const grantedScope = tokenData.scope as string | undefined;

  let accountName = "Google Analytics 4";
  try {
    const summariesRes = await fetchAux(
      "https://analyticsadmin.googleapis.com/v1beta/accountSummaries",
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );
    if (summariesRes.ok) {
      const data = await summariesRes.json() as { accountSummaries?: Array<{ displayName?: string; propertySummaries?: Array<{ displayName?: string }> }> };
      const first = data.accountSummaries?.[0];
      const propName = first?.propertySummaries?.[0]?.displayName;
      accountName = propName ?? first?.displayName ?? "Google Analytics 4";
    }
  } catch {
    // use default
  }

  // upsertToken also resets status=active, statusReason=null, refreshFailures=0.
  await upsertToken(workspaceId, {
    platform: "ga4",
    accountName,
    accessToken: safeEncrypt(accessToken),
    refreshToken: refreshToken ? safeEncrypt(refreshToken) : null,
    expiresAt: expiresIn ? new Date(Date.now() + expiresIn * 1000) : null,
    connected: true,
    scope: grantedScope ?? null,
  });

  await invalidateWorkspaceCache(workspaceId);
  redirectToFrontend(res, "success", "ga4");
}));

// ─── THREADS ────────────────────────────────────────────────────────────────

router.get("/auth/threads/connect", oauthFlowRoute("threads", async (req, res) => {
  const { userId, workspaceId, creds } = await beginConnect(req, "threads");
  const state = await createOauthState("threads", userId, workspaceId);
  const params = new URLSearchParams({
    client_id: creds.clientId,
    redirect_uri: getCallbackUrl("threads"),
    response_type: "code",
    scope: "threads_basic,threads_manage_insights",
    state,
  });
  res.redirect(`https://threads.net/oauth/authorize?${params}`);
}));

router.get("/auth/threads/callback", oauthFlowRoute("threads", async (req, res) => {
  const { code, creds, workspaceId } = await beginCallback(req, "threads");

  const tokenData = await readTokenResponse(await exchange("https://graph.threads.net/oauth/access_token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: creds.clientId,
      client_secret: creds.clientSecret,
      grant_type: "authorization_code",
      redirect_uri: getCallbackUrl("threads"),
      code,
    }),
  }));
  let accessToken = tokenData.access_token;
  let expiresIn = tokenData.expires_in as number | undefined;

  // Try to exchange for long-lived token (60 days)
  try {
    const llRes = await fetchAux(
      `https://graph.threads.net/access_token?grant_type=th_exchange_token&client_secret=${encodeURIComponent(creds.clientSecret)}&access_token=${encodeURIComponent(accessToken)}`
    );
    if (llRes.ok) {
      const data = await llRes.json() as Record<string, unknown>;
      accessToken = (data.access_token as string) ?? accessToken;
      expiresIn = (data.expires_in as number) ?? expiresIn;
    }
  } catch {
    // use short-lived token
  }

  let accountName = "Threads Account";
  try {
    const profileRes = await fetchAux(
      `https://graph.threads.net/v1.0/me?fields=id,username,name&access_token=${encodeURIComponent(accessToken)}`
    );
    if (profileRes.ok) {
      const profile = await profileRes.json() as Record<string, unknown>;
      accountName = (profile.username as string) ?? (profile.name as string) ?? "Threads Account";
    }
  } catch {
    // use default
  }

  await upsertToken(workspaceId, {
    platform: "threads",
    accountName,
    accessToken: safeEncrypt(accessToken),
    refreshToken: null,
    expiresAt: expiresIn ? new Date(Date.now() + expiresIn * 1000) : null,
    connected: true,
    scope: "threads_basic,threads_manage_insights",
  });

  await invalidateWorkspaceCache(workspaceId);
  redirectToFrontend(res, "success", "threads");
}));

// ─── UNKNOWN PLATFORM ───────────────────────────────────────────────────────

/** A connect/callback for a platform without an OAuth flow is still a navigation: redirect, never JSON. */
const unknownPlatformFlow = (req: RouteRequest, res: RouteResponse) => {
  const raw = req.params["platform"];
  const platform = typeof raw === "string" && (OAUTH_PLATFORMS as readonly string[]).includes(raw) ? raw : null;
  return oauthFlowRoute(platform, async () => {
    throw new OAuthFlowError("provider_error");
  })(req, res);
};
router.get("/auth/:platform/connect", unknownPlatformFlow);
router.get("/auth/:platform/callback", unknownPlatformFlow);

export default router;
