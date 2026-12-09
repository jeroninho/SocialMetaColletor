import { Router } from "express";
import { and, desc, eq, gte } from "drizzle-orm";
import { db, metadataTable } from "@workspace/db";
import { ListRecentMetadataQueryParams } from "@workspace/api-zod";
import { cached, wsKey } from "../services/RedisClient.js";
import { getMetadataSyncQueue, startSyncWorker } from "../queues/metadataSyncQueue.js";
import { syncWorkspace } from "../services/syncRunner.js";
import { requireRole } from "../middleware/workspace.js";
import { listWorkspaceTokens } from "../services/workspaceData.js";
import { YouTubeProvider, type NormalizedPlatformMetrics } from "../services/YouTubeProvider.js";
import { MetaProvider } from "../services/MetaProvider.js";
import { TikTokProvider } from "../services/TikTokProvider.js";
import { TwitterProvider } from "../services/TwitterProvider.js";

const router = Router();
const CACHE_TTL = parseInt(process.env["CACHE_TTL_SECONDS"] ?? "60", 10);
const PROVIDER_METRICS_TTL = parseInt(
  process.env["PROVIDER_METRICS_TTL_SECONDS"] ?? "600",
  10,
);
const PROVIDER_FETCH_TIMEOUT_MS = parseInt(
  process.env["PROVIDER_FETCH_TIMEOUT_MS"] ?? "4000",
  10,
);

const youtube = new YouTubeProvider();
const meta = new MetaProvider();
const tiktok = new TikTokProvider();
const twitter = new TwitterProvider();

startSyncWorker();

router.get("/dashboard/summary", async (req, res) => {
  const workspaceId = req.workspace!.id;
  let hit = false;

  const summary = await cached(
    wsKey(workspaceId, "dashboard:summary:v2"),
    CACHE_TTL,
    async () => buildDashboardSummary(req, workspaceId),
    { onHit: () => { hit = true; } },
  );

  res.setHeader("X-Cache", hit ? "HIT" : "MISS");
  res.json(summary);
});

function withTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`${label}_timeout_${ms}ms`)),
      ms,
    );
    p.then(
      (v) => { clearTimeout(timer); resolve(v); },
      (e) => { clearTimeout(timer); reject(e); },
    );
  });
}

async function buildDashboardSummary(
  req: Parameters<Parameters<typeof router.get>[1]>[0],
  workspaceId: string,
) {
  const allTokens = await listWorkspaceTokens(workspaceId);
  const tokenByPlatform = new Map(allTokens.map((t) => [t.platform, t] as const));

  type PlatformResult = {
    platform: string;
    connected: boolean;
    analyticsAvailable: boolean;
    /** null when the platform has no token in this workspace or the provider call failed. */
    metrics: NormalizedPlatformMetrics | null;
  };

  async function safeFetch(
    platform: string,
    fn: () => Promise<NormalizedPlatformMetrics>,
    hasScope: boolean,
  ): Promise<PlatformResult> {
    const token = tokenByPlatform.get(platform);
    const connected = !!token?.connected;
    if (!connected || !token?.accessToken) {
      return { platform, connected: false, analyticsAvailable: false, metrics: null };
    }

    const cacheKey = wsKey(workspaceId, `provider:metrics:${platform}:28`);
    let providerCacheHit = false;

    try {
      const metrics = await cached(
        cacheKey,
        PROVIDER_METRICS_TTL,
        () => withTimeout(fn(), PROVIDER_FETCH_TIMEOUT_MS, `${platform}_fetch`),
        {
          onHit: () => { providerCacheHit = true; },
          // Skip caching empty/degraded payloads so we don't pin a bad
          // response for the full TTL when an upstream is briefly flaky.
          cacheIf: (v) =>
            v.totalViews > 0 ||
            v.postsCount > 0 ||
            v.impressions > 0 ||
            v.followers > 0,
        },
      );
      req.log.debug(
        { platform, workspaceId, cacheHit: providerCacheHit },
        "dashboard: provider metrics",
      );
      const hasSignal =
        metrics.totalViews > 0 ||
        metrics.postsCount > 0 ||
        metrics.impressions > 0 ||
        metrics.followers > 0;
      return { platform, connected: true, analyticsAvailable: hasScope && hasSignal, metrics };
    } catch (err) {
      req.log.error({ err, platform }, "dashboard: normalized metrics failed");
      return { platform, connected: true, analyticsAvailable: false, metrics: null };
    }
  }

  const ytToken = tokenByPlatform.get("youtube");
  const igToken = tokenByPlatform.get("instagram");
  const fbToken = tokenByPlatform.get("facebook");
  const ttToken = tokenByPlatform.get("tiktok");
  const twToken = tokenByPlatform.get("twitter");

  const results: PlatformResult[] = await Promise.all([
    safeFetch(
      "youtube",
      () => youtube.getNormalizedMetrics(ytToken!.accessToken, ytToken!.scope, 28),
      youtube.hasAnalyticsScope(ytToken?.scope),
    ),
    safeFetch(
      "instagram",
      () => meta.getInstagramNormalizedMetrics(igToken!.accessToken, igToken!.scope, 28),
      meta.hasInstagramInsightsScope(igToken?.scope),
    ),
    safeFetch(
      "facebook",
      () => meta.getFacebookNormalizedMetrics(fbToken!.accessToken, fbToken!.scope, 28),
      meta.hasFacebookInsightsScope(fbToken?.scope),
    ),
    safeFetch(
      "tiktok",
      () => tiktok.getNormalizedMetrics(ttToken!.accessToken, ttToken!.scope, 28),
      tiktok.hasVideoListScope(ttToken?.scope),
    ),
    safeFetch(
      "twitter",
      () => twitter.getNormalizedMetrics(twToken!.accessToken, twToken!.scope, 28),
      twitter.hasReadScope(twToken?.scope),
    ),
  ]);

  const platformBreakdown = results.map((r) => ({
    platform: r.platform,
    connected: r.connected,
    analyticsAvailable: r.analyticsAvailable,
    metrics: r.metrics
      ? { ...r.metrics, engagementRate: parseFloat(r.metrics.engagementRate.toFixed(2)) }
      : null,
  }));

  // Totals only consider platforms that actually returned metrics.
  const withMetrics = platformBreakdown.flatMap((p) => (p.metrics ? [p.metrics] : []));
  const totalFollowers = withMetrics.reduce((s, m) => s + m.followers, 0);
  const totalViews = withMetrics.reduce((s, m) => s + m.totalViews, 0);
  const totalContent = withMetrics.reduce((s, m) => s + m.postsCount, 0);
  const totalEngagements = withMetrics.reduce(
    (s, m) => s + Math.round((m.engagementRate / 100) * m.totalViews),
    0,
  );
  const averageEngagementRate = withMetrics.length > 0
    ? withMetrics.reduce((s, m) => s + m.engagementRate, 0) / withMetrics.length
    : 0;

  return {
    totalPlatforms: 5,
    connectedPlatforms: platformBreakdown.filter((p) => p.connected).length,
    totalFollowers,
    totalContent,
    totalViews,
    totalEngagements,
    averageEngagementRate: parseFloat(averageEngagementRate.toFixed(2)),
    platformBreakdown,
    lastSyncAt: new Date().toISOString(),
    _source: "db",
  };
}

router.get("/dashboard/recent-metadata", async (req, res) => {
  const parsed = ListRecentMetadataQueryParams.safeParse(req.query);
  const limit = parsed.success ? (parsed.data.limit ?? 10) : 10;
  const workspaceId = req.workspace!.id;

  let hit = false;
  const payload = await cached(
    wsKey(workspaceId, `dashboard:recent:${limit}`),
    120,
    async () => buildRecentMetadata(workspaceId, limit),
    { onHit: () => { hit = true; } },
  );
  res.setHeader("X-Cache", hit ? "HIT" : "MISS");
  res.json(payload);
});

async function buildRecentMetadata(workspaceId: string, limit: number) {
  const dbEntries = await db
    .select()
    .from(metadataTable)
    .where(eq(metadataTable.workspaceId, workspaceId))
    .orderBy(desc(metadataTable.collectedAt))
    .limit(limit);

  return { items: dbEntries, total: dbEntries.length };
}

const TREND_DAYS = 90;
const TREND_PLATFORMS = ["youtube", "instagram", "facebook", "tiktok", "twitter"] as const;

router.get("/dashboard/engagement-trends", async (req, res) => {
  const workspaceId = req.workspace!.id;
  let hit = false;
  const payload = await cached(
    wsKey(workspaceId, "dashboard:trends:v2"),
    300,
    async () => {
      const since = new Date(Date.now() - TREND_DAYS * 86400_000);
      const rows = await db
        .select()
        .from(metadataTable)
        .where(and(eq(metadataTable.workspaceId, workspaceId), gte(metadataTable.collectedAt, since)))
        .orderBy(desc(metadataTable.collectedAt));

      // Real collected rows only: engagement = likes + comments + shares per day and platform.
      const byDate = new Map<string, Record<string, number>>();
      for (const r of rows) {
        const date = r.collectedAt.toISOString().slice(0, 10);
        const point = byDate.get(date) ?? Object.fromEntries(TREND_PLATFORMS.map((p) => [p, 0]));
        point[r.platform] = (point[r.platform] ?? 0) + r.likes + r.comments + r.shares;
        byDate.set(date, point);
      }
      const dataPoints = [...byDate.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([date, point]) => ({ date, ...point }));
      return { period: "last-90-days", dataPoints };
    },
    { onHit: () => { hit = true; } },
  );
  res.setHeader("X-Cache", hit ? "HIT" : "MISS");
  res.json(payload);
});

const SYNC_DEFAULT_PLATFORMS = ["youtube", "instagram", "facebook"];

router.post("/metadata/sync", requireRole("editor"), async (req, res) => {
  const workspaceId = req.workspace!.id;
  const body = (req.body ?? {}) as { platforms?: unknown };
  const platforms =
    Array.isArray(body.platforms) && body.platforms.length > 0
      ? body.platforms.filter((p): p is string => typeof p === "string")
      : SYNC_DEFAULT_PLATFORMS;

  try {
    const queue = getMetadataSyncQueue();
    if (queue) {
      const job = await queue.add("sync", {
        workspaceId,
        platforms,
        requestedBy: req.user?.sub ?? null,
      });
      res.status(202).json({ jobId: job.id });
      return;
    }
    const results = await syncWorkspace(workspaceId, platforms);
    res.json({ results });
  } catch (err) {
    console.error("[Sync] Failed to run sync:", err);
    res.status(500).json({ error: "sync_failed" });
  }
});

export default router;
