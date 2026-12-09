import { db, metadataTable } from "@workspace/db";
import { YouTubeProvider } from "./YouTubeProvider.js";
import { MetaProvider } from "./MetaProvider.js";
import { getWorkspaceToken } from "./workspaceData.js";
import { cacheDelByPattern, wsKey } from "./RedisClient.js";

export type SyncPlatformResult = {
  platform: string;
  status: "synced" | "not_connected" | "failed";
  inserted: number;
  error?: string;
};

type MetadataEntry = Omit<typeof metadataTable.$inferInsert, "workspaceId">;

/**
 * Note on columns: `metadata` numeric columns are NOT NULL DEFAULT 0, so a metric the
 * provider does not report for a content type (e.g. shares on YouTube videos) is stored
 * as 0 by schema constraint. Rates are only computed from values the provider returned.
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
      shares: 0,
      impressions: 0,
      reach: 0,
      engagementRate: v.views > 0 ? ((v.likes + v.comments) / v.views) * 100 : 0,
    }));
    if (analytics.available) {
      entries.push({
        platform: "youtube",
        contentType: "channel-analytics",
        contentId: `channel-period-${analytics.periodDays}d`,
        title: `Channel analytics — last ${analytics.periodDays} days`,
        views: analytics.views,
        likes: analytics.likes,
        comments: analytics.comments,
        shares: analytics.shares,
        impressions: analytics.thumbnailImpressions,
        reach: analytics.views,
        engagementRate:
          analytics.views > 0
            ? ((analytics.likes + analytics.comments + analytics.shares) / analytics.views) * 100
            : 0,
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
      views: p.reach,
      likes: p.likes,
      comments: p.comments,
      shares: 0,
      impressions: p.reach,
      reach: p.reach,
      engagementRate: p.reach > 0 ? ((p.likes + p.comments) / p.reach) * 100 : 0,
    }));
  }

  if (platform === "facebook") {
    const engagement = await new MetaProvider().getFacebookRecentEngagement(token.accessToken);
    return engagement.posts.map((p) => ({
      platform: "facebook",
      contentType: "post",
      contentId: p.postId,
      title: p.caption || null,
      views: p.reach,
      likes: p.likes,
      comments: p.comments,
      shares: p.shares,
      impressions: p.reach,
      reach: p.reach,
      engagementRate: p.reach > 0 ? ((p.likes + p.comments + p.shares) / p.reach) * 100 : 0,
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
      const token = await getWorkspaceToken(workspaceId, platform);
      if (!token?.connected || !token.accessToken) {
        results.push({ platform, status: "not_connected", inserted: 0 });
        continue;
      }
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
