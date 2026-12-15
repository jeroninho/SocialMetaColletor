import { Router } from "express";
import { and, desc, eq, gte } from "drizzle-orm";
import { db, metadataTable } from "@workspace/db";
import { ListRecentMetadataQueryParams } from "@workspace/api-zod";
import { cached, providerMetricsKey, wsKey } from "../services/RedisClient.js";
import { getMetadataSyncQueue, startSyncWorker } from "../queues/metadataSyncQueue.js";
import { SYNC_SUPPORTED_PLATFORMS, syncWorkspace } from "../services/syncRunner.js";
import { requireRole } from "../middleware/workspace.js";
import { listWorkspaceTokens } from "../services/workspaceData.js";
import { resolveUsableToken, type UsableToken } from "../services/tokenLifecycle.js";
import type { Token } from "@workspace/db";
import { NeedsReconnectError, withTokenRetry } from "../services/providerCall.js";
import { errorFields } from "../utils/errorFields.js";
import { avgKnown, dayOf, latestSnapshots, sumKnown } from "../services/metadataAggregation.js";
import { hasMetricSignal, roundRate, roundedMetrics } from "../services/platformAnalytics.js";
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
    wsKey(workspaceId, "dashboard:summary:v4"),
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
  // Every token goes through the lifecycle (refresh on use, spec 5.2) before a provider call.
  const usableEntries = await Promise.all(
    allTokens.map(async (t) => {
      try {
        return [t.platform, await resolveUsableToken(t)] as const;
      } catch (err) {
        // Lifecycle bookkeeping failed (DB): keep the previous behaviour for this row.
        req.log.warn({ platform: t.platform, ...errorFields(err) }, "dashboard: token lifecycle failed");
        const fallback: UsableToken = t.connected && t.accessToken ? { kind: "ok", token: t } : { kind: "not_connected" };
        return [t.platform, fallback] as const;
      }
    }),
  );
  const usableByPlatform = new Map(usableEntries);
  const tokenByPlatform = new Map<string, Token>(
    usableEntries.flatMap(([p, u]) => (u.kind === "ok" ? [[p, u.token] as const] : [])),
  );

  type PlatformResult = {
    platform: string;
    connected: boolean;
    analyticsAvailable: boolean;
    /** null when the platform has no token in this workspace or the provider call failed. */
    metrics: NormalizedPlatformMetrics | null;
    /** true when an account is connected but its token is unusable until the user reconnects. */
    needsReconnect: boolean;
  };

  async function safeFetch(
    platform: string,
    fn: () => Promise<NormalizedPlatformMetrics>,
    hasScope: boolean,
  ): Promise<PlatformResult> {
    const usable = usableByPlatform.get(platform);
    if (usable?.kind === "needs_reconnect") {
      // Connected, but the token is dead: never call the provider with it.
      return { platform, connected: true, analyticsAvailable: false, metrics: null, needsReconnect: true };
    }
    const token = tokenByPlatform.get(platform);
    if (!token) {
      return { platform, connected: false, analyticsAvailable: false, metrics: null, needsReconnect: false };
    }

    const cacheKey = wsKey(workspaceId, providerMetricsKey(platform, 28));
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
          cacheIf: (v) => hasMetricSignal(v) || (v.followers ?? 0) > 0,
        },
      );
      req.log.debug(
        { platform, workspaceId, cacheHit: providerCacheHit },
        "dashboard: provider metrics",
      );
      // analyticsAvailable only with the real analytics/insights scope AND a reported period metric.
      return { platform, connected: true, analyticsAvailable: hasScope && hasMetricSignal(metrics), metrics, needsReconnect: false };
    } catch (err) {
      if (err instanceof NeedsReconnectError) {
        // The provider rejected the token and the forced refresh found the grant dead.
        return { platform, connected: true, analyticsAvailable: false, metrics: null, needsReconnect: true };
      }
      req.log.error({ platform, ...errorFields(err) }, "dashboard: normalized metrics failed");
      return { platform, connected: true, analyticsAvailable: false, metrics: null, needsReconnect: false };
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
      // Google: a 401 forces a refresh (retry once, or needsReconnect), see withTokenRetry.
      () => withTokenRetry(ytToken!, (t) => youtube.getNormalizedMetrics(t.accessToken, t.scope, 28)),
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
    metrics: r.metrics ? roundedMetrics(r.metrics) : null,
    needsReconnect: r.needsReconnect,
  }));

  // Totals only use values the providers actually reported: unknown (null) is skipped,
  // and a total is null when no platform reported that metric (never an invented 0).
  const withMetrics = platformBreakdown.flatMap((p) => (p.metrics ? [p.metrics] : []));
  const totalFollowers = sumKnown(withMetrics.map((m) => m.followers));
  const totalViews = sumKnown(withMetrics.map((m) => m.totalViews));
  const totalContent = sumKnown(withMetrics.map((m) => m.postsCount));
  // Engagement count = rate x views of the same period; only where real analytics exist
  // (e.g. a YouTube rate from recent videos x lifetime views would be an invented number).
  const totalEngagements = sumKnown(
    results.map((r) =>
      r.analyticsAvailable && r.metrics?.engagementRate != null && r.metrics.totalViews != null
        ? Math.round((r.metrics.engagementRate / 100) * r.metrics.totalViews)
        : null,
    ),
  );
  const averageEngagementRate = avgKnown(withMetrics.map((m) => m.engagementRate));

  return {
    totalPlatforms: 5,
    connectedPlatforms: platformBreakdown.filter((p) => p.connected).length,
    totalFollowers,
    totalContent,
    totalViews,
    totalEngagements,
    averageEngagementRate: roundRate(averageEngagementRate),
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
    wsKey(workspaceId, "dashboard:trends:v3"),
    300,
    async () => {
      const since = new Date(Date.now() - TREND_DAYS * 86400_000);
      const rows = await db
        .select()
        .from(metadataTable)
        .where(and(eq(metadataTable.workspaceId, workspaceId), gte(metadataTable.collectedAt, since)))
        .orderBy(desc(metadataTable.collectedAt));

      // Real collected rows only. Each sync stores a new snapshot with running totals, so a
      // day uses only the latest snapshot per content (channel-analytics aggregate excluded).
      // Engagement = sum of the known likes/comments/shares; null when nothing is known.
      const byDate = new Map<string, Record<string, number | null>>();
      for (const r of latestSnapshots(rows, true)) {
        const date = dayOf(r);
        const point = byDate.get(date) ?? Object.fromEntries(TREND_PLATFORMS.map((p) => [p, null]));
        const engagement = sumKnown([r.likes, r.comments, r.shares]);
        point[r.platform] = sumKnown([point[r.platform], engagement]);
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

const SYNC_DEFAULT_PLATFORMS = [...SYNC_SUPPORTED_PLATFORMS];
const SYNC_MAX_PLATFORMS_IN_BODY = 10;

router.post("/metadata/sync", requireRole("editor"), async (req, res) => {
  const workspaceId = req.workspace!.id;
  const body = (req.body ?? {}) as { platforms?: unknown };
  let platforms: string[] = SYNC_DEFAULT_PLATFORMS;
  if (Array.isArray(body.platforms) && body.platforms.length > 0) {
    const supported: readonly string[] = SYNC_SUPPORTED_PLATFORMS;
    const raw = body.platforms;
    const invalid =
      raw.length > SYNC_MAX_PLATFORMS_IN_BODY ||
      raw.some((p) => typeof p !== "string" || !supported.includes(p));
    if (invalid) {
      res.status(400).json({
        error: "invalid_platforms",
        message: `platforms must be a list of supported platforms: ${supported.join(", ")}`,
      });
      return;
    }
    platforms = [...new Set(raw as string[])];
  }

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
