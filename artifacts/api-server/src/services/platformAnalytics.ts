import type { NormalizedPlatformMetrics } from "./YouTubeProvider.js";

/** Rounds a known rate; unknown stays null (never 0). */
export function roundRate(rate: number | null | undefined, digits = 2): number | null {
  return rate == null ? null : parseFloat(rate.toFixed(digits));
}

/** True when the provider reported at least one positive period metric (followers alone is not analytics). */
export function hasMetricSignal(m: NormalizedPlatformMetrics): boolean {
  return [m.totalViews, m.impressions, m.reach, m.postsCount].some((v) => v != null && v > 0);
}

/** Same metrics with the engagement rate rounded for the API. */
export function roundedMetrics(m: NormalizedPlatformMetrics): NormalizedPlatformMetrics {
  return { ...m, engagementRate: roundRate(m.engagementRate) };
}

/**
 * Common `/{platform}/analytics` body built from normalized metrics. Unknown
 * metrics are null; nothing is derived from a different metric (spec 6.9).
 */
export function analyticsFromNormalized(
  platform: string,
  normalized: NormalizedPlatformMetrics,
  hasScope: boolean,
) {
  const hasSignal = hasMetricSignal(normalized);
  return {
    platform,
    totalContent: normalized.postsCount,
    totalViews: normalized.totalViews,
    averageEngagementRate: roundRate(normalized.engagementRate),
    followerCount: normalized.followers,
    normalized: roundedMetrics(normalized),
    analyticsAvailable: hasScope && hasSignal,
    analyticsReason: !hasScope ? "insufficient_scope" : !hasSignal ? "no_signal" : "ok",
    periodDays: normalized.periodDays,
  };
}
