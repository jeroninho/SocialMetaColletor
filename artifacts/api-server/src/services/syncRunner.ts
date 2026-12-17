import { db, metadataTable } from "@workspace/db";
import { YouTubeProvider } from "./YouTubeProvider.js";
import { MetaProvider } from "./MetaProvider.js";
import { getUsableToken } from "./tokenLifecycle.js";
import { logger } from "../lib/logger.js";
import { cacheDelByPattern, wsKey } from "./RedisClient.js";
import { CHANNEL_ANALYTICS_CONTENT_TYPE } from "./metadataAggregation.js";

export type SyncPlatformResult = {
  platform: string;
  status: "synced" | "not_connected" | "failed";
  inserted: number;
  error?: string;
};

type MetadataEntry = Omit<typeof metadataTable.$inferInsert, "workspaceId">;

/** Platforms the runner can collect. Others are rejected up front by the routes. */
export const SYNC_SUPPORTED_PLATFORMS = ["youtube", "instagram", "facebook"] as const;

/** Engagement rate (%) from known values only; null when the base is unknown or zero. */
function rateOf(interactions: number, base: number | null | undefined): number | null {
  return base != null && base > 0 ? (interactions / base) * 100 : null;
}

/**
 * `metadata` metric columns are nullable: a metric the provider does not report for a
 * content type (e.g. shares on YouTube videos, reach on Instagram media) is stored as
 * null, never 0 (spec 6.9). Rates are only computed from values the provider returned.
 */
async function fetchEntries(
  platform: string,
  token: { accessToken: string; scope: string | null },
): Promise<MetadataEntry[]> {
  if (platform === "youtube") {
    const youtube = new YouTubeProvider();
    const [engagement, analytics] = await Promise.all([
      youtube.getRecentEngagement(token.accessToken),
      youtube.getChannelAnalytics(token.accessToken, token.scope, 28),
    ]);
    const entries: MetadataEntry[] = engagement.videos.map((v) => ({
      platform: "youtube",
      contentType: "video",
      contentId: v.videoId,
      title: v.title,
      views: v.views,
      likes: v.likes,
      comments: v.comments,
      shares: null,
      impressions: null,
      reach: null,
      engagementRate: rateOf(v.likes + v.comments, v.views),
    }));
    if (analytics.available) {
      entries.push({
        platform: "youtube",
        contentType: CHANNEL_ANALYTICS_CONTENT_TYPE,
        contentId: `channel-period-${analytics.periodDays}d`,
        title: `Channel analytics — last ${analytics.periodDays} days`,
        views: analytics.views,
        likes: analytics.likes,
        comments: analytics.comments,
        shares: analytics.shares,
        impressions: analytics.thumbnailImpressions,
        reach: null,
        engagementRate: rateOf(analytics.likes + analytics.comments + analytics.shares, analytics.views),
      });
    }
    return entries;
  }

  if (platform === "instagram") {
    const engagement = await new MetaProvider().getInstagramRecentEngagement(token.accessToken);
    return engagement.posts.map((p) => ({
      platform: "instagram",
      contentType: "media",
      contentId: p.postId,
      title: p.caption || null,
      views: null,
      likes: p.likes,
      comments: p.comments,
      shares: p.shares,
      impressions: null,
      reach: p.reach,
      engagementRate: rateOf(p.likes + p.comments + (p.shares ?? 0), p.reach),
    }));
  }

  if (platform === "facebook") {
    const engagement = await new MetaProvider().getFacebookRecentEngagement(token.accessToken);
    return engagement.posts.map((p) => ({
      platform: "facebook",
      contentType: "post",
      contentId: p.postId,
      title: p.caption || null,
      views: null,
      likes: p.likes,
      comments: p.comments,
      shares: p.shares,
      impressions: null,
      reach: p.reach,
      engagementRate: rateOf(p.likes + p.comments + (p.shares ?? 0), p.reach),
    }));
  }

  throw new Error(`Sync not supported for platform: ${platform}`);
}

/** Collects metadata of each platform for one workspace. Platforms are isolated from each other. */
export async function syncWorkspace(
  workspaceId: string,
  platforms: string[],
): Promise<SyncPlatformResult[]> {
  const results: SyncPlatformResult[] = [];

  for (const platform of platforms) {
    try {
      const usable = await getUsableToken(workspaceId, platform);
      if (usable.kind !== "ok") {
        // Background path: skip without calling the provider with a dead token (spec 5.7).
        logger.info(
          { platform, workspaceId, reason: usable.kind === "needs_reconnect" ? usable.reason : "not_connected" },
          "sync: skipping connection without a usable token",
        );
        results.push({ platform, status: "not_connected", inserted: 0 });
        continue;
      }
      const token = usable.token;
      const entries = await fetchEntries(platform, token);
      if (entries.length > 0) {
        await db.insert(metadataTable).values(entries.map((e) => ({ ...e, workspaceId })));
      }
      results.push({ platform, status: "synced", inserted: entries.length });
    } catch (err) {
      results.push({
        platform,
        status: "failed",
        inserted: 0,
        error: err instanceof Error ? err.message : "Unknown error",
      });
    }
  }

  try {
    await cacheDelByPattern(wsKey(workspaceId, ""));
  } catch {
    // cache invalidation is best effort
  }
  return results;
}
