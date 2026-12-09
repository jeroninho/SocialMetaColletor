/**
 * Public base URL of the frontend (APP_BASE_URL), validated as an absolute http(s) URL.
 * Used for OAuth callback/redirect URLs and invite links, so a misconfigured value can
 * never produce a `javascript:` or relative link. Throws when APP_BASE_URL is invalid.
 */
export function getBaseUrl(): string {
  const configuredUrl = process.env.APP_BASE_URL?.trim();
  if (!configuredUrl) return "http://localhost:5173";

  try {
    const url = new URL(configuredUrl);
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      throw new Error("unsupported protocol");
    }
    return url.toString().replace(/\/$/, "");
  } catch {
    throw new Error("APP_BASE_URL must be an absolute http(s) URL.");
  }
}
