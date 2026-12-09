import { Router } from "express";
import type { Response } from "express";
import type { Token } from "@workspace/db";
import { TikTokProvider } from "../services/TikTokProvider.js";
import { cached, wsKey } from "../services/RedisClient.js";
import { requireConnectedToken } from "../services/workspaceData.js";

const router = Router();
const tiktok = new TikTokProvider();

function upstreamError(res: Response, err: unknown, fallback: string) {
  res.status(502).json({
    error: "tiktok_api_failed",
    reason: "upstream_error",
    message: err instanceof Error ? err.message : fallback,
  });
}

router.get("/tiktok/profile", async (req, res) => {
  const token = await requireConnectedToken(req.workspace!.id, "tiktok", res);
  if (!token) return;

  try {
    const u = await tiktok.getUserInfo(token.accessToken);
    res.json({
      id: u.openId,
      uniqueId: u.username,
      nickname: u.displayName,
      followerCount: u.followerCount,
      followingCount: u.followingCount,
      videoCount: u.videoCount,
      heartCount: u.likesCount,
      avatarUrl: u.avatarUrl ?? null,
    });
  } catch (err) {
    upstreamError(res, err, "Failed to fetch TikTok profile.");
  }
});

router.get("/tiktok/videos", async (req, res) => {
  const limit = parseInt(req.query.limit as string) || 20;
  const offset = parseInt(req.query.offset as string) || 0;

  const token = await requireConnectedToken(req.workspace!.id, "tiktok", res);
  if (!token) return;

  try {
    const videos = await tiktok.getRecentVideos(token.accessToken, 20);
    const items = videos.slice(offset, offset + limit).map((v) => ({
      id: v.id,
      description: v.title ?? "",
      viewCount: v.viewCount,
      likeCount: v.likeCount,
      commentCount: v.commentCount,
      shareCount: v.shareCount,
      createTime: v.createTime,
      platform: "tiktok",
    }));
    res.json({ items, total: videos.length, limit, offset });
  } catch (err) {
    upstreamError(res, err, "Failed to fetch TikTok videos.");
  }
});

router.get("/tiktok/analytics", async (req, res) => {
  const workspaceId = req.workspace!.id;
  const token = await requireConnectedToken(workspaceId, "tiktok", res);
  if (!token) return;

  let hit = false;
  const payload = await cached(
    wsKey(workspaceId, "tiktok:analytics:v1"),
    900,
    async () => buildTikTokAnalytics(req, token),
    {
      onHit: () => { hit = true; },
      cacheIf: (v) => v.analyticsReason !== "upstream_error",
    },
  );
  res.setHeader("X-Cache", hit ? "HIT" : "MISS");
  res.json(payload);
});

async function buildTikTokAnalytics(
  req: Parameters<Parameters<typeof router.get>[1]>[0],
  token: Token,
) {
  try {
    const normalized = await tiktok.getNormalizedMetrics(token.accessToken, token.scope, 28);
    const hasScope = tiktok.hasVideoListScope(token.scope);
    const hasSignal = normalized.totalViews > 0;
    return {
      platform: "tiktok",
      totalContent: normalized.postsCount,
      totalViews: normalized.totalViews,
      totalLikes: Math.round((normalized.engagementRate / 100) * normalized.totalViews),
      averageEngagementRate: parseFloat(normalized.engagementRate.toFixed(2)),
      followerCount: normalized.followers,
      normalized,
      analyticsAvailable: hasScope && hasSignal,
      analyticsReason: !hasScope ? "insufficient_scope" : !hasSignal ? "no_signal" : "ok",
      periodDays: normalized.periodDays,
    };
  } catch (err) {
    req.log.error({ err }, "tiktok analytics failed");
    return { platform: "tiktok", analyticsAvailable: false, analyticsReason: "upstream_error" };
  }
}

export default router;
