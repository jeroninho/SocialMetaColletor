import { PermanentRefreshError, type Refresher } from "./registry.js";
import { httpPostForm } from "../../utils/http.js";

export const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
export const GOOGLE_REFRESH_MARGIN_MS = 5 * 60_000;
const DEFAULT_TIMEOUT_MS = 10_000;
/** Google access tokens last one hour; used only if `expires_in` is missing. */
const DEFAULT_EXPIRES_IN_S = 3600;

type GoogleTokenResponse = {
  access_token?: string;
  expires_in?: number;
  refresh_token?: string;
  scope?: string;
  error?: string;
};

/**
 * Google (YouTube, GA4) refresher: `POST /token` with `grant_type=refresh_token`.
 * `invalid_grant` is permanent (revoked); timeouts, 5xx and network errors are
 * plain errors (transient). Error messages never contain tokens or secrets.
 */
export function makeGoogleRefresher(opts: { timeoutMs?: number } = {}): Refresher {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  return {
    marginMs: GOOGLE_REFRESH_MARGIN_MS,
    async refresh(token, creds) {
      if (!token.refreshToken) throw new Error("google_refresh_failed: no refresh token stored");

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      let res: Response;
      let data: GoogleTokenResponse;
      try {
        res = await fetch(GOOGLE_TOKEN_URL, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            grant_type: "refresh_token",
            refresh_token: token.refreshToken,
            client_id: creds.clientId,
            client_secret: creds.clientSecret,
          }).toString(),
          signal: controller.signal,
        });
        data = (await res.json().catch(() => ({}))) as GoogleTokenResponse;
      } catch (err) {
        const aborted = controller.signal.aborted;
        throw Object.assign(
          new Error(
            aborted
              ? `google_refresh_failed: timeout after ${timeoutMs}ms`
              : `google_refresh_failed: ${err instanceof Error ? err.message : "network error"}`,
          ),
          // Logged by the lifecycle (messages are not logged).
          { code: aborted ? "timeout" : "network_error" },
        );
      } finally {
        clearTimeout(timer);
      }

      if (data.error === "invalid_grant") {
        throw new PermanentRefreshError("revoked", "google_refresh_failed: invalid_grant");
      }
      if (!res.ok || !data.access_token) {
        throw Object.assign(
          new Error(`google_refresh_failed: HTTP ${res.status}${data.error ? ` (${data.error})` : ""}`),
          { code: `http_${res.status}` },
        );
      }

      const expiresIn = typeof data.expires_in === "number" ? data.expires_in : DEFAULT_EXPIRES_IN_S;
      return {
        accessToken: data.access_token,
        ...(data.refresh_token ? { refreshToken: data.refresh_token } : {}),
        expiresAt: new Date(Date.now() + expiresIn * 1000),
        ...(data.scope ? { scope: data.scope } : {}),
      };
    },
  };
}

export const googleRefresher: Refresher = makeGoogleRefresher();

export const GOOGLE_REVOKE_URL = "https://oauth2.googleapis.com/revoke";
const REVOKE_TIMEOUT_MS = 5_000;

/**
 * Revokes a Google grant (`POST /revoke`, token in the form body, never in the
 * URL). Revoking either the refresh or the access token ends the whole grant,
 * which YouTube and GA4 share. Throws on timeout, network error or non-2xx;
 * the error never contains the token.
 */
export async function revokeGoogleToken(
  token: string,
  opts: { timeoutMs?: number } = {},
): Promise<void> {
  await httpPostForm(GOOGLE_REVOKE_URL, { token }, { timeoutMs: opts.timeoutMs ?? REVOKE_TIMEOUT_MS });
}
