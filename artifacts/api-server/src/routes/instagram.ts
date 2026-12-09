import { Router } from "express";
import type { Token } from "@workspace/db";
import { ListInstagramMediaQueryParams } from "@workspace/api-zod";
import { MetaProvider } from "../services/MetaProvider.js";
import { cached, wsKey } from "../services/RedisClient.js";
import { requireConnectedToken } from "../services/workspaceData.js";

const router = Router();
const meta = new MetaProvider();

function upstreamError(res: import("express").Response, err: unknown, fallback: string) {
  res.status(502).json({
    error: "instagram_api_failed",
    reason: "upstream_error",
    message: err instanceof Error ? err.message : fallback,
  });
}

router.get("/instagram/profile", async (req, res) => {
  const token = await requireConnectedToken(req.workspace!.id, "instagram", res);
  if (!token) return;

  try {
    const basics = await meta.getInstagramProfileBasics(token.accessToken, token.scope);
    res.json({
      platform: "instagram",
      username: token.accountName,
      // null = unknown (e.g. token without the insights scope), never an invented 0.
      followersCount: basics.followers,
      mediaCount: basics.mediaCount,
    });
  } catch (err) {
    upstreamError(res, err, "Failed to fetch Instagram profile.");
  }
});

router.get("/instagram/media", async (req, res) => {
  const parsed = ListInstagramMediaQueryParams.safeParse(req.query);
  const limit = parsed.success ? (parsed.data.limit ?? 20) : 20;
  const offset = parsed.success ? (parsed.data.offset ?? 0) : 0;

  const token = await requireConnectedToken(req.workspace!.id, "instagram", res);
  if (!token) return;

  try {
    const recent = await meta.getInstagramRecentEngagement(token.accessToken, Math.min(limit + offset, 50));
    const items = recent.posts.slice(offset, offset + limit).map((p) => ({
      id: p.postId,
      caption: p.caption,
      likeCount: p.likes,
      commentsCount: p.comments,
      timestamp: p.publishedAt,
      platform: "instagram",
    }));
    res.json({ items, total: recent.posts.length, limit, offset });
  } catch (err) {
    upstreamError(res, err, "Failed to fetch Instagram media.");
  }
});

router.get("/instagram/analytics", async (req, res) => {
  const workspaceId = req.workspace!.id;
  const token = await requireConnectedToken(workspaceId, "instagram", res);
  if (!token) return;

  let hit = false;
  const payload = await cached(
    wsKey(workspaceId, "instagram:analytics:v1"),
    600,
    async () => buildInstagramAnalytics(req, token),
    {
      onHit: () => { hit = true; },
      cacheIf: (v) => v.analyticsReason !== "upstream_error",
    },
  );
  res.setHeader("X-Cache", hit ? "HIT" : "MISS");
  res.json(payload);
});

async function buildInstagramAnalytics(
  req: Parameters<Parameters<typeof router.get>[1]>[0],
  token: Token,
) {
  try {
    const normalized = await meta.getInstagramNormalizedMetrics(token.accessToken, token.scope, 28);
    const hasScope = meta.hasInstagramInsightsScope(token.scope);
    const hasSignal = normalized.totalViews > 0 || normalized.postsCount > 0;
    return {
      platform: "instagram",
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
    req.log.error({ err }, "instagram analytics failed");
    return { platform: "instagram", analyticsAvailable: false, analyticsReason: "upstream_error" };
  }
}

export default router;
