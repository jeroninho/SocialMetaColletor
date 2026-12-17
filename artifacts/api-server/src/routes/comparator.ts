import { Router } from "express";
import { and, eq, gte, lt } from "drizzle-orm";
import { db, metadataTable } from "@workspace/db";
import { cached, wsKey } from "../services/RedisClient.js";
import { listWorkspaceTokens } from "../services/workspaceData.js";
import { avgKnown, dayOf, latestSnapshots, sumKnown } from "../services/metadataAggregation.js";

const router = Router();

const VALID_PLATFORMS = ["youtube", "instagram", "facebook", "tiktok", "twitter"];

const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function isValidDate(dateStr: string): boolean {
  if (!ISO_DATE_PATTERN.test(dateStr)) return false;
  const d = new Date(dateStr);
  return !isNaN(d.getTime());
}

type MetadataRow = typeof metadataTable.$inferSelect;

const round2 = (v: number | null) => (v == null ? null : parseFloat(v.toFixed(2)));

/**
 * Aggregates the workspace's collected metadata rows into per-day data points. Real rows only.
 * Each sync stores a new snapshot with running totals, so a day uses only the latest snapshot
 * of each content, and the period summary uses the latest snapshot of each content in the
 * period. Unknown metrics stay null (never 0).
 */
function buildPeriodData(platform: string, startDate: string, endDate: string, rows: MetadataRow[]) {
  const days = Math.max(1, Math.ceil((new Date(endDate).getTime() - new Date(startDate).getTime()) / 86400_000));

  const byDay = new Map<string, MetadataRow[]>();
  for (const r of latestSnapshots(rows, true)) {
    const day = dayOf(r);
    byDay.set(day, [...(byDay.get(day) ?? []), r]);
  }

  const points = [...byDay.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, list]) => ({
      date,
      views: sumKnown(list.map((r) => r.views)),
      likes: sumKnown(list.map((r) => r.likes)),
      comments: sumKnown(list.map((r) => r.comments)),
      shares: sumKnown(list.map((r) => r.shares)),
      engagementRate: round2(avgKnown(list.map((r) => r.engagementRate))),
    }));

  const latest = latestSnapshots(rows, false);
  return {
    platform,
    period: { startDate, endDate, days },
    summary: {
      totalViews: sumKnown(latest.map((r) => r.views)),
      totalLikes: sumKnown(latest.map((r) => r.likes)),
      totalComments: sumKnown(latest.map((r) => r.comments)),
      totalShares: sumKnown(latest.map((r) => r.shares)),
      avgEngagementRate: round2(avgKnown(latest.map((r) => r.engagementRate))),
      // Not tracked in collected metadata: reported as unknown instead of invented.
      followers: null,
      growthRate: null,
    },
    dataPoints: points,
  };
}

router.get("/comparator", async (req, res) => {
  const platformsRaw = (req.query.platforms as string) || "";
  const startDate = (req.query.startDate as string) || "";
  const endDate = (req.query.endDate as string) || "";

  if (!platformsRaw.trim()) {
    res.status(400).json({ error: "platforms parameter is required" });
    return;
  }

  const platforms = platformsRaw.split(",").map((p) => p.trim().toLowerCase()).filter(Boolean);
  const invalidPlatforms = platforms.filter((p) => !VALID_PLATFORMS.includes(p));
  if (invalidPlatforms.length > 0) {
    res.status(400).json({ error: `Invalid platforms: ${invalidPlatforms.join(", ")}. Valid: ${VALID_PLATFORMS.join(", ")}` });
    return;
  }

  const DAY_MS = 86400_000;
  if ((startDate && !isValidDate(startDate)) || (endDate && !isValidDate(endDate))) {
    res.status(400).json({ error: "Invalid date format. Use YYYY-MM-DD." });
    return;
  }

  const effectiveEnd = endDate || new Date().toISOString().split("T")[0]!;
  const effectiveStart =
    startDate || new Date(new Date(effectiveEnd).getTime() - 30 * DAY_MS).toISOString().split("T")[0]!;

  if (new Date(effectiveStart) >= new Date(effectiveEnd)) {
    res.status(400).json({ error: "startDate must be before endDate" });
    return;
  }

  const workspaceId = req.workspace!.id;
  const key = wsKey(workspaceId, `comparator:v2:${[...platforms].sort().join(",")}:${effectiveStart}:${effectiveEnd}`);
  let hit = false;
  const payload = await cached(
    key,
    300,
    async () => {
      // Only platforms connected in this workspace take part in the comparison.
      const tokens = await listWorkspaceTokens(workspaceId);
      const connected = VALID_PLATFORMS.filter((p) => tokens.some((t) => t.platform === p && t.connected));
      const compared = platforms.filter((p) => connected.includes(p));

      const rows = compared.length === 0 ? [] : await db
        .select()
        .from(metadataTable)
        .where(and(
          eq(metadataTable.workspaceId, workspaceId),
          gte(metadataTable.collectedAt, new Date(effectiveStart)),
          lt(metadataTable.collectedAt, new Date(new Date(effectiveEnd).getTime() + DAY_MS)),
        ));

      return {
        comparison: compared.map((p) =>
          buildPeriodData(p, effectiveStart, effectiveEnd, rows.filter((r) => r.platform === p)),
        ),
        notConnected: platforms.filter((p) => !connected.includes(p)),
        availablePlatforms: connected,
      };
    },
    { onHit: () => { hit = true; } },
  );
  res.setHeader("X-Cache", hit ? "HIT" : "MISS");
  res.json(payload);
});

export default router;
