import { Router } from "express";
import type { Token } from "@workspace/db";
import { ListYoutubeVideosQueryParams } from "@workspace/api-zod";
import { YouTubeProvider, type VideoEngagement } from "../services/YouTubeProvider.js";
import { cached, wsKey } from "../services/RedisClient.js";
import { roundRate, roundedMetrics } from "../services/platformAnalytics.js";
import { requireConnectedToken } from "../services/workspaceData.js";
import { NeedsReconnectError, sendProviderFailure, withTokenRetry } from "../services/providerCall.js";
import { errorFields } from "../utils/errorFields.js";

const router = Router();
const youtube = new YouTubeProvider();
const ANALYTICS_PERIOD_DAYS = 28;

function toVideoItem(v: VideoEngagement) {
  return {
    id: v.videoId,
    title: v.title,
    publishedAt: v.publishedAt,
    viewCount: v.views,
    likeCount: v.likes,
    commentCount: v.comments,
    thumbnailUrl: v.thumbnailUrl ?? `https://i.ytimg.com/vi/${v.videoId}/mqdefault.jpg`,
    platform: "youtube",
  };
}

router.get("/youtube/channel", async (req, res) => {
  const token = await requireConnectedToken(req.workspace!.id, "youtube", res);
  if (!token) return;

  // Real Data API metadata merged with Analytics. Failures are surfaced
  // explicitly; no placeholder data is ever returned.
  try {
    const [stats, analytics] = await withTokenRetry(token, (t) => Promise.all([
      youtube.getChannelStats(t.accessToken),
      youtube.getChannelAnalytics(t.accessToken, t.scope, ANALYTICS_PERIOD_DAYS),
    ]));
    const a = analytics.available ? analytics : null;

    res.json({
      id: stats.channelId,
      title: stats.title,
      description: stats.description ?? "",
      subscriberCount: stats.subscribers,
      videoCount: stats.videoCount,
      viewCount: stats.totalViews,
      thumbnailUrl: stats.thumbnailUrl ?? null,
      publishedAt: stats.publishedAt,
      analyticsAvailable: analytics.available,
      analyticsReason: analytics.available
        ? "ok"
        : youtube.hasAnalyticsScope(token.scope)
          ? "upstream_error"
          : "insufficient_scope",
      periodDays: analytics.periodDays,
      // Period metrics only exist with YouTube Analytics; otherwise unknown (null), never 0.
      watchTimeMinutes: a?.watchTimeMinutes ?? null,
      averageViewDuration: a?.averageViewDuration ?? null,
      thumbnailImpressions: a?.thumbnailImpressions ?? null,
      thumbnailCtr: a?.thumbnailCtr ?? null,
      subscribersGained: a?.subscribersGained ?? null,
      subscribersLost: a?.subscribersLost ?? null,
      viewsInPeriod: a?.views ?? null,
      likesInPeriod: a?.likes ?? null,
      commentsInPeriod: a?.comments ?? null,
      sharesInPeriod: a?.shares ?? null,
    });
  } catch (err) {
    req.log?.warn({ platform: "youtube", ...errorFields(err) }, "youtube: channel fetch failed");
    sendProviderFailure(res, err, {
      error: "youtube_data_api_failed",
      reason: "upstream_error",
      analyticsAvailable: false,
    });
  }
});

router.get("/youtube/videos", async (req, res) => {
  const parsed = ListYoutubeVideosQueryParams.safeParse(req.query);
  const limit = parsed.success ? (parsed.data.limit ?? 20) : 20;
  const offset = parsed.success ? (parsed.data.offset ?? 0) : 0;

  const token = await requireConnectedToken(req.workspace!.id, "youtube", res);
  if (!token) return;

  try {
    const recent = await withTokenRetry(token, (t) => youtube.getRecentEngagement(t.accessToken, Math.min(limit + offset, 50)));
    const items = recent.videos.slice(offset, offset + limit).map(toVideoItem);
    res.json({ items, total: recent.videos.length, limit, offset });
  } catch (err) {
    req.log?.warn({ platform: "youtube", ...errorFields(err) }, "youtube: videos fetch failed");
    sendProviderFailure(res, err, { error: "youtube_data_api_failed", reason: "upstream_error" });
  }
});

router.get("/youtube/videos/:videoId", async (req, res) => {
  const token = await requireConnectedToken(req.workspace!.id, "youtube", res);
  if (!token) return;

  try {
    const recent = await withTokenRetry(token, (t) => youtube.getRecentEngagement(t.accessToken, 50));
    const video = recent.videos.find((v) => v.videoId === req.params.videoId);
    if (!video) {
      res.status(404).json({ error: "Video not found" });
      return;
    }
    res.json(toVideoItem(video));
  } catch (err) {
    req.log?.warn({ platform: "youtube", ...errorFields(err) }, "youtube: video fetch failed");
    sendProviderFailure(res, err, { error: "youtube_data_api_failed", reason: "upstream_error" });
  }
});

router.get("/youtube/analytics", async (req, res) => {
  const workspaceId = req.workspace!.id;
  const token = await requireConnectedToken(workspaceId, "youtube", res);
  if (!token) return;

  let hit = false;
  let payload: Awaited<ReturnType<typeof buildYoutubeAnalytics>> | ReturnType<typeof analyticsErrorPayload>;
  try {
    payload = await cached<typeof payload>(
      wsKey(workspaceId, "youtube:analytics:v1"),
      300,
      async () => {
        try {
          return await withTokenRetry(token, buildYoutubeAnalytics);
        } catch (err) {
          // Needs reconnect is answered as 409 below (and never cached).
          if (err instanceof NeedsReconnectError) throw err;
          req.log?.warn({ platform: "youtube", ...errorFields(err) }, "youtube: analytics fetch failed");
          return analyticsErrorPayload(token);
        }
      },
      {
        onHit: () => { hit = true; },
        cacheIf: (v) => !("error" in v) && v.analyticsReason !== "upstream_error",
      },
    );
  } catch (err) {
    sendProviderFailure(res, err, analyticsErrorPayload(token));
    return;
  }
  res.setHeader("X-Cache", hit ? "HIT" : "MISS");
  if ("error" in payload) {
    res.status(502).json(payload);
    return;
  }
  res.json(payload);
});

/** Stable 502 body: no provider text. */
function analyticsErrorPayload(token: Token) {
  const reason = youtube.hasAnalyticsScope(token.scope) ? "upstream_error" : "insufficient_scope";
  return {
    error: "youtube_analytics_failed",
    reason,
    analyticsAvailable: false,
    analyticsReason: reason,
  };
}

/** Throws on provider failure (the caller turns it into a retry, a 409 or a stable 502). */
async function buildYoutubeAnalytics(token: Token) {
  const [stats, analytics, normalized, recent] = await Promise.all([
    youtube.getChannelStats(token.accessToken),
    youtube.getChannelAnalytics(token.accessToken, token.scope, ANALYTICS_PERIOD_DAYS),
    youtube.getNormalizedMetrics(token.accessToken, token.scope, ANALYTICS_PERIOD_DAYS),
    // Top content is best-effort: a failure here must not fail the whole payload.
    youtube.getRecentEngagement(token.accessToken, 10).catch(() => null),
  ]);

  const videos = recent?.videos ?? [];
  const a = analytics.available ? analytics : null;
  // With Analytics: period totals. Without: lifetime channel views plus likes/comments of
  // the recent videos; shares and growth are unknown (null), never 0.
  const totalViews = a ? a.views : stats.totalViews;
  const totalLikes = a ? a.likes : recent ? videos.reduce((s, v) => s + v.likes, 0) : null;
  const totalComments = a ? a.comments : recent ? videos.reduce((s, v) => s + v.comments, 0) : null;
  const totalShares = a ? a.shares : null;
  const recentViews = videos.reduce((s, v) => s + v.views, 0);
  const averageEngagementRate = a
    ? (a.views > 0 ? ((a.likes + a.comments + a.shares) / a.views) * 100 : null)
    // rate from the same videos' own views (not lifetime channel views)
    : recentViews > 0
      ? (videos.reduce((s, v) => s + v.likes + v.comments, 0) / recentViews) * 100
      : null;

  return {
    platform: "youtube",
    totalContent: stats.videoCount,
    totalViews,
    totalLikes,
    totalComments,
    totalShares,
    averageEngagementRate: roundRate(averageEngagementRate),
    followerCount: stats.subscribers,
    growthRate: a && stats.subscribers > 0
      ? parseFloat((((a.subscribersGained - a.subscribersLost) / stats.subscribers) * 100).toFixed(2))
      : null,
    topContent: [...videos]
      .sort((a, b) => b.views - a.views)
      .slice(0, 3)
      .map((v) => ({
        id: v.videoId,
        title: v.title,
        views: v.views,
        likes: v.likes,
        engagementRate: v.views > 0
          ? parseFloat((((v.likes + v.comments) / v.views) * 100).toFixed(2))
          : null,
        platform: "youtube",
      })),
    normalized: roundedMetrics(normalized),
    analyticsAvailable: analytics.available,
    analyticsReason: analytics.available
      ? "ok"
      : youtube.hasAnalyticsScope(token.scope)
        ? "upstream_error"
        : "insufficient_scope",
    watchTimeMinutes: a?.watchTimeMinutes ?? null,
    thumbnailImpressions: a?.thumbnailImpressions ?? null,
    thumbnailCtr: roundRate(a?.thumbnailCtr, 4),
    subscribersGained: a?.subscribersGained ?? null,
    subscribersLost: a?.subscribersLost ?? null,
    periodDays: analytics.periodDays,
  };
}

export default router;
