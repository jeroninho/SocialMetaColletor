import { eq } from "drizzle-orm";
import { db, oauthCredentialsTable } from "@workspace/db";
import { safeDecrypt } from "../utils/crypto.js";

/**
 * OAuth client credentials per platform. Lookup order: the admin panel row
 * (oauth_credentials), then the .env pair, then the sibling platform's panel
 * row (GA4 reuses the YouTube Google client).
 */
const ENV_MAP: Record<string, { idKey: string; secretKey: string }> = {
  youtube: { idKey: "YOUTUBE_CLIENT_ID", secretKey: "YOUTUBE_CLIENT_SECRET" },
  instagram: { idKey: "INSTAGRAM_CLIENT_ID", secretKey: "INSTAGRAM_CLIENT_SECRET" },
  facebook: { idKey: "FACEBOOK_CLIENT_ID", secretKey: "FACEBOOK_CLIENT_SECRET" },
  tiktok: { idKey: "TIKTOK_CLIENT_KEY", secretKey: "TIKTOK_CLIENT_SECRET" },
  twitter: { idKey: "TWITTER_CLIENT_ID", secretKey: "TWITTER_CLIENT_SECRET" },
  ga4: { idKey: "YOUTUBE_CLIENT_ID", secretKey: "YOUTUBE_CLIENT_SECRET" },
  threads: { idKey: "THREADS_CLIENT_ID", secretKey: "THREADS_CLIENT_SECRET" },
};

// Platforms that reuse another platform's OAuth client when their own creds are missing.
// GA4 shares the Google OAuth client with YouTube.
const CREDS_FALLBACK_PLATFORM: Record<string, string> = {
  ga4: "youtube",
};

/** Anything that can run a select: the global `db` or a transaction handle. */
type Executor = Pick<typeof db, "select">;

/**
 * `executor` lets a caller holding a transaction (e.g. the token refresh under
 * a row lock) read on its own connection instead of taking a second one from
 * the pool.
 */
export async function getCreds(
  platform: string,
  executor: Executor = db,
): Promise<{ clientId: string; clientSecret: string } | null> {
  try {
    const [row] = await executor
      .select()
      .from(oauthCredentialsTable)
      .where(eq(oauthCredentialsTable.platform, platform))
      .limit(1);
    if (row) {
      return { clientId: safeDecrypt(row.clientId), clientSecret: safeDecrypt(row.clientSecret) };
    }
  } catch {
    // fall through to env / sibling
  }

  const env = ENV_MAP[platform];
  if (env) {
    const clientId = process.env[env.idKey];
    const clientSecret = process.env[env.secretKey];
    if (clientId && clientSecret) return { clientId, clientSecret };
  }

  // Last resort: check sibling platform's DB-stored creds (e.g. GA4 -> YouTube).
  const sibling = CREDS_FALLBACK_PLATFORM[platform];
  if (sibling) {
    try {
      const [row] = await executor
        .select()
        .from(oauthCredentialsTable)
        .where(eq(oauthCredentialsTable.platform, sibling))
        .limit(1);
      if (row) {
        return { clientId: safeDecrypt(row.clientId), clientSecret: safeDecrypt(row.clientSecret) };
      }
    } catch {
      // give up
    }
  }

  return null;
}

/**
 * Which of `platforms` have credentials, with the same rule as `getCreds`
 * (panel row, then the .env pair, then the sibling's panel row) but in a
 * single query that reads only the platform names, never the secrets.
 */
export async function configuredPlatforms(platforms: readonly string[]): Promise<Record<string, boolean>> {
  let panel = new Set<string>();
  try {
    const rows = await db.select({ platform: oauthCredentialsTable.platform }).from(oauthCredentialsTable);
    panel = new Set(rows.map((r) => r.platform));
  } catch {
    // Same as getCreds: a failed panel read falls back to the .env.
  }
  const out: Record<string, boolean> = {};
  for (const p of platforms) {
    const env = ENV_MAP[p];
    const fromEnv = !!env && !!process.env[env.idKey] && !!process.env[env.secretKey];
    const sibling = CREDS_FALLBACK_PLATFORM[p];
    out[p] = panel.has(p) || fromEnv || (!!sibling && panel.has(sibling));
  }
  return out;
}
