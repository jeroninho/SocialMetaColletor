import { Router } from "express";
import type { Response } from "express";
import type { Token } from "@workspace/db";
import { TwitterProvider } from "../services/TwitterProvider.js";
import { cached, wsKey } from "../services/RedisClient.js";
import { requireConnectedToken } from "../services/workspaceData.js";

const router = Router();
const twitter = new TwitterProvider();

function upstreamError(res: Response, err: unknown, fallback: string) {
  res.status(502).json({
    error: "twitter_api_failed",
    reason: "upstream_error",
    message: err instanceof Error ? err.message : fallback,
  });
}

router.get("/twitter/profile", async (req, res) => {
  const token = await requireConnectedToken(req.workspace!.id, "twitter", res);
  if (!token) return;

  try {
    const u = await twitter.getUserInfo(token.accessToken);
    res.json({
      id: u.id,
      username: u.username,
      name: u.name,
      followersCount: u.followersCount,
      followingCount: u.followingCount,
      tweetCount: u.tweetCount,
      listedCount: u.listedCount,
    });
  } catch (err) {
    upstreamError(res, err, "Failed to fetch X/Twitter profile.");
  }
});

router.get("/twitter/tweets", async (req, res) => {
  const limit = parseInt(req.query.limit as string) || 20;
  const offset = parseInt(req.query.offset as string) || 0;

  const token = await requireConnectedToken(req.workspace!.id, "twitter", res);
  if (!token) return;

  try {
    const user = await twitter.getUserInfo(token.accessToken);
    const tweets = await twitter.getRecentTweets(token.accessToken, user.id, Math.min(limit + offset, 100));
    const items = tweets.slice(offset, offset + limit).map((t) => ({ ...t, platform: "twitter" }));
    res.json({ items, total: tweets.length, limit, offset });
  } catch (err) {
    upstreamError(res, err, "Failed to fetch tweets.");
  }
});

router.get("/twitter/analytics", async (req, res) => {
  const workspaceId = req.workspace!.id;
  const token = await requireConnectedToken(workspaceId, "twitter", res);
  if (!token) return;

  let hit = false;
  const payload = await cached(
    wsKey(workspaceId, "twitter:analytics:v1"),
    900,
    async () => buildTwitterAnalytics(req, token),
    {
      onHit: () => { hit = true; },
      cacheIf: (v) => v.analyticsReason !== "upstream_error",
    },
  );
  res.setHeader("X-Cache", hit ? "HIT" : "MISS");
  res.json(payload);
});

async function buildTwitterAnalytics(
  req: Parameters<Parameters<typeof router.get>[1]>[0],
  token: Token,
) {
  try {
    const normalized = await twitter.getNormalizedMetrics(token.accessToken, token.scope, 28);
    const hasScope = twitter.hasReadScope(token.scope);
    const hasSignal = normalized.totalViews > 0 || normalized.impressions > 0;
    return {
      platform: "twitter",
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
    req.log.error({ err }, "twitter analytics failed");
    return { platform: "twitter", analyticsAvailable: false, analyticsReason: "upstream_error" };
  }
}

export default router;
