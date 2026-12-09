import { Router } from "express";
import type { Token } from "@workspace/db";
import { ListFacebookPostsQueryParams } from "@workspace/api-zod";
import { MetaProvider } from "../services/MetaProvider.js";
import { cached, wsKey } from "../services/RedisClient.js";
import { requireConnectedToken } from "../services/workspaceData.js";

const router = Router();
const meta = new MetaProvider();

function upstreamError(res: import("express").Response, err: unknown, fallback: string) {
  res.status(502).json({
    error: "facebook_api_failed",
    reason: "upstream_error",
    message: err instanceof Error ? err.message : fallback,
  });
}

router.get("/facebook/page", async (req, res) => {
  const token = await requireConnectedToken(req.workspace!.id, "facebook", res);
  if (!token) return;

  try {
    const normalized = await meta.getFacebookNormalizedMetrics(token.accessToken, token.scope, 28);
    res.json({
      platform: "facebook",
      name: token.accountName,
      followersCount: normalized.followers,
    });
  } catch (err) {
    upstreamError(res, err, "Failed to fetch Facebook page.");
  }
});

router.get("/facebook/posts", async (req, res) => {
  const parsed = ListFacebookPostsQueryParams.safeParse(req.query);
  const limit = parsed.success ? (parsed.data.limit ?? 20) : 20;
  const offset = parsed.success ? (parsed.data.offset ?? 0) : 0;

  const token = await requireConnectedToken(req.workspace!.id, "facebook", res);
  if (!token) return;

  try {
    const recent = await meta.getFacebookRecentEngagement(token.accessToken, Math.min(limit + offset, 50));
    const items = recent.posts.slice(offset, offset + limit).map((p) => ({
      id: p.postId,
      message: p.caption,
      likeCount: p.likes,
      commentCount: p.comments,
      shareCount: p.shares,
      createdTime: p.publishedAt,
      platform: "facebook",
    }));
    res.json({ items, total: recent.posts.length, limit, offset });
  } catch (err) {
    upstreamError(res, err, "Failed to fetch Facebook posts.");
  }
});

router.get("/facebook/analytics", async (req, res) => {
  const workspaceId = req.workspace!.id;
  const token = await requireConnectedToken(workspaceId, "facebook", res);
  if (!token) return;

  let hit = false;
  const payload = await cached(
    wsKey(workspaceId, "facebook:analytics:v1"),
    600,
    async () => buildFacebookAnalytics(req, token),
    {
      onHit: () => { hit = true; },
      cacheIf: (v) => v.analyticsReason !== "upstream_error",
    },
  );
  res.setHeader("X-Cache", hit ? "HIT" : "MISS");
  res.json(payload);
});

async function buildFacebookAnalytics(
  req: Parameters<Parameters<typeof router.get>[1]>[0],
  token: Token,
) {
  try {
    const normalized = await meta.getFacebookNormalizedMetrics(token.accessToken, token.scope, 28);
    const hasInsights = meta.hasFacebookInsightsScope(token.scope);
    const hasSignal = normalized.totalViews > 0 || normalized.impressions > 0;
    return {
      platform: "facebook",
      totalContent: normalized.postsCount,
      totalViews: normalized.totalViews,
      totalLikes: Math.round((normalized.engagementRate / 100) * normalized.totalViews),
      averageEngagementRate: parseFloat(normalized.engagementRate.toFixed(2)),
      followerCount: normalized.followers,
      normalized,
      analyticsAvailable: hasInsights && hasSignal,
      analyticsReason: !hasInsights ? "insufficient_scope" : !hasSignal ? "no_signal" : "ok",
      periodDays: normalized.periodDays,
    };
  } catch (err) {
    req.log.error({ err }, "facebook analytics failed");
    return { platform: "facebook", analyticsAvailable: false, analyticsReason: "upstream_error" };
  }
}

export default router;
