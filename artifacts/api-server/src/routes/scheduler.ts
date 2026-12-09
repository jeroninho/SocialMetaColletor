import { Router } from "express";
import { eq, desc, and, count, sql } from "drizzle-orm";
import { db, syncSchedulesTable } from "@workspace/db";
import { SYNC_SUPPORTED_PLATFORMS, syncWorkspace } from "../services/syncRunner.js";
import { requireRole } from "../middleware/workspace.js";

const router = Router();

export const activeTimers = new Map<number, NodeJS.Timeout>();

// Only platforms the sync runner can collect (tiktok/twitter would always fail with "Sync not supported").
const VALID_PLATFORMS: readonly string[] = SYNC_SUPPORTED_PLATFORMS;
const MAX_INTERVAL = 1440;
const MIN_INTERVAL = 5;
const MAX_SCHEDULES_PER_WORKSPACE = 5;
const MAX_TOTAL_SCHEDULES = 50;

function scheduleSync(scheduleId: number, workspaceId: string, intervalMinutes: number, platforms: string[]) {
  clearSchedule(scheduleId);
  const timer = setInterval(async () => {
    try {
      const schedule = await db.select().from(syncSchedulesTable).where(eq(syncSchedulesTable.id, scheduleId)).limit(1);
      if (!schedule[0] || !schedule[0].enabled) {
        clearSchedule(scheduleId);
        return;
      }
      const results = await syncWorkspace(schedule[0].workspaceId, platforms);
      const failed = results.filter((x) => x.status === "failed");
      for (const r of failed) {
        console.warn(`[Scheduler] ${r.platform} failed: ${r.error}`);
      }
      if (results.length > 0 && failed.length === results.length) {
        // Nothing synced: keep the previous lastRunAt so the UI does not report a successful run.
        console.error(`[Scheduler] Auto-sync failed for every platform (schedule ${scheduleId}): ${platforms.join(", ")}`);
        return;
      }
      await db.update(syncSchedulesTable).set({ lastRunAt: new Date() }).where(eq(syncSchedulesTable.id, scheduleId));
      console.log(`[Scheduler] Auto-sync executed for platforms: ${platforms.join(", ")}`);
    } catch (err) {
      console.error("[Scheduler] Sync error:", err);
    }
  }, intervalMinutes * 60 * 1000);
  activeTimers.set(scheduleId, timer);
}

function clearSchedule(scheduleId: number) {
  const existing = activeTimers.get(scheduleId);
  if (existing) {
    clearInterval(existing);
    activeTimers.delete(scheduleId);
  }
}

export async function rehydrateSchedules() {
  try {
    const schedules = await db.select().from(syncSchedulesTable).where(eq(syncSchedulesTable.enabled, true));
    for (const schedule of schedules) {
      scheduleSync(schedule.id, schedule.workspaceId, schedule.intervalMinutes, schedule.platforms.split(","));
    }
    if (schedules.length > 0) {
      console.log(`[Scheduler] Rehydrated ${schedules.length} active schedule(s)`);
    }
  } catch (err) {
    console.error("[Scheduler] Failed to rehydrate schedules:", err);
  }
}

rehydrateSchedules();

router.get("/scheduler/schedules", async (req, res) => {
  const workspaceId = req.workspace!.id;
  try {
    const schedules = await db.select().from(syncSchedulesTable)
      .where(eq(syncSchedulesTable.workspaceId, workspaceId))
      .orderBy(desc(syncSchedulesTable.createdAt));
    res.json({ items: schedules });
  } catch {
    res.json({ items: [] });
  }
});

router.post("/scheduler/schedules", requireRole("editor"), async (req, res) => {
  const workspaceId = req.workspace!.id;
  const { platforms, intervalMinutes } = req.body as { platforms: string[]; intervalMinutes: number };

  if (!platforms?.length || !intervalMinutes) {
    res.status(400).json({ error: "Platforms and interval are required" });
    return;
  }

  if (typeof intervalMinutes !== "number" || intervalMinutes < MIN_INTERVAL || intervalMinutes > MAX_INTERVAL) {
    res.status(400).json({ error: `Interval must be between ${MIN_INTERVAL} and ${MAX_INTERVAL} minutes` });
    return;
  }

  if (!Array.isArray(platforms) || platforms.some((p) => typeof p !== "string")) {
    res.status(400).json({ error: "Platforms must be an array of strings" });
    return;
  }

  const invalidPlatforms = platforms.filter((p) => !VALID_PLATFORMS.includes(p));
  if (invalidPlatforms.length > 0) {
    res.status(400).json({
      error: `Invalid or unsupported platforms: ${invalidPlatforms.join(", ")}. Supported: ${VALID_PLATFORMS.join(", ")}`,
    });
    return;
  }

  const uniquePlatforms = [...new Set(platforms)];

  if (uniquePlatforms.length > VALID_PLATFORMS.length) {
    res.status(400).json({ error: `Cannot specify more than ${VALID_PLATFORMS.length} platforms` });
    return;
  }

  let limitError: "workspace" | "global" | null = null;
  let newSchedule: typeof syncSchedulesTable.$inferSelect | null = null;

  try {
    await db.transaction(async (tx) => {
      // Acquire a transaction-scoped advisory lock so concurrent requests
      // cannot both pass the quota checks before either inserts.
      // Key (42, 0) is an arbitrary stable namespace for scheduler quotas.
      await tx.execute(sql`SELECT pg_advisory_xact_lock(42, 0)`);

      const [[workspaceCount], [totalCount]] = await Promise.all([
        tx.select({ value: count() }).from(syncSchedulesTable).where(eq(syncSchedulesTable.workspaceId, workspaceId)),
        tx.select({ value: count() }).from(syncSchedulesTable),
      ]);

      if (workspaceCount.value >= MAX_SCHEDULES_PER_WORKSPACE) {
        limitError = "workspace";
        return;
      }

      if (totalCount.value >= MAX_TOTAL_SCHEDULES) {
        limitError = "global";
        return;
      }

      [newSchedule] = await tx.insert(syncSchedulesTable).values({
        workspaceId,
        createdBy: req.user!.sub,
        platforms: uniquePlatforms.join(","),
        intervalMinutes,
        enabled: true,
      }).returning();
    });
  } catch {
    res.status(500).json({ error: "Failed to create schedule" });
    return;
  }

  if (limitError === "workspace") {
    res.status(429).json({ error: `Schedule limit reached. Maximum ${MAX_SCHEDULES_PER_WORKSPACE} schedules per workspace.` });
    return;
  }
  if (limitError === "global") {
    res.status(429).json({ error: "Service schedule capacity reached. Please try again later." });
    return;
  }

  scheduleSync(newSchedule!.id, workspaceId, intervalMinutes, uniquePlatforms);
  res.status(201).json(newSchedule);
});

router.patch("/scheduler/schedules/:id/toggle", requireRole("editor"), async (req, res) => {
  const workspaceId = req.workspace!.id;
  const id = parseInt(String(req.params.id));
  try {
    const existing = await db.select().from(syncSchedulesTable)
      .where(and(eq(syncSchedulesTable.id, id), eq(syncSchedulesTable.workspaceId, workspaceId)))
      .limit(1);
    if (!existing[0]) {
      res.status(404).json({ error: "Schedule not found" });
      return;
    }
    const newEnabled = !existing[0].enabled;
    const [updated] = await db.update(syncSchedulesTable).set({ enabled: newEnabled })
      .where(and(eq(syncSchedulesTable.id, id), eq(syncSchedulesTable.workspaceId, workspaceId)))
      .returning();
    if (!updated) {
      res.status(404).json({ error: "Schedule not found" });
      return;
    }

    if (newEnabled) {
      scheduleSync(id, existing[0].workspaceId, existing[0].intervalMinutes, existing[0].platforms.split(","));
    } else {
      clearSchedule(id);
    }

    res.json(updated);
  } catch {
    res.status(500).json({ error: "Failed to toggle schedule" });
  }
});

router.delete("/scheduler/schedules/:id", requireRole("editor"), async (req, res) => {
  const workspaceId = req.workspace!.id;
  const id = parseInt(String(req.params.id));
  try {
    // Scoped delete first: the in-process timer is only stopped when this workspace owned the row.
    const deleted = await db.delete(syncSchedulesTable)
      .where(and(eq(syncSchedulesTable.id, id), eq(syncSchedulesTable.workspaceId, workspaceId)))
      .returning({ id: syncSchedulesTable.id });
    if (deleted.length === 0) {
      res.status(404).json({ error: "Schedule not found" });
      return;
    }
    clearSchedule(id);
    res.json({ success: true });
  } catch {
    res.status(500).json({ error: "Failed to delete schedule" });
  }
});

export default router;
