/**
 * Aggregation helpers for collected `metadata` rows.
 *
 * Every sync inserts a NEW snapshot of the same posts with running totals, so
 * summing all rows of a period multiplies the numbers by the number of syncs.
 * Readers therefore keep only the latest snapshot per content, and never add
 * the YouTube channel-wide aggregate row to per-content sums.
 *
 * Metric columns are nullable (null = not reported): sums and averages only use
 * known values and stay null when nothing is known (spec 6.9).
 */

/** contentType of the YouTube channel-wide aggregate row (not a piece of content). */
export const CHANNEL_ANALYTICS_CONTENT_TYPE = "channel-analytics";

export interface SnapshotRow {
  platform: string;
  contentType: string;
  contentId: string;
  collectedAt: Date;
}

/** UTC day (YYYY-MM-DD) of a row's collection time. */
export function dayOf(row: { collectedAt: Date }): string {
  return row.collectedAt.toISOString().slice(0, 10);
}

/**
 * Latest snapshot per (platform, contentId) — per UTC day when `perDay` is true,
 * otherwise across all given rows. Channel-analytics rows are excluded.
 */
export function latestSnapshots<T extends SnapshotRow>(rows: T[], perDay: boolean): T[] {
  const latest = new Map<string, T>();
  for (const r of rows) {
    if (r.contentType === CHANNEL_ANALYTICS_CONTENT_TYPE) continue;
    const key = `${perDay ? dayOf(r) : ""}|${r.platform}|${r.contentId}`;
    const prev = latest.get(key);
    if (!prev || r.collectedAt.getTime() > prev.collectedAt.getTime()) latest.set(key, r);
  }
  return [...latest.values()];
}

/** Sum of the known values; null when none is known. */
export function sumKnown(values: Array<number | null | undefined>): number | null {
  let total: number | null = null;
  for (const v of values) {
    if (v != null) total = (total ?? 0) + v;
  }
  return total;
}

/** Average of the known values; null when none is known. */
export function avgKnown(values: Array<number | null | undefined>): number | null {
  const known = values.filter((v): v is number => v != null);
  return known.length > 0 ? known.reduce((s, v) => s + v, 0) / known.length : null;
}
