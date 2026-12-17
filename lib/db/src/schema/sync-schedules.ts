import { pgTable, serial, text, integer, boolean, timestamp } from "drizzle-orm/pg-core";
import { usersTable } from "./users";
import { workspacesTable } from "./workspaces";

export const syncSchedulesTable = pgTable("sync_schedules", {
  id: serial("id").primaryKey(),
  workspaceId: text("workspace_id").notNull().references(() => workspacesTable.id, { onDelete: "cascade" }),
  createdBy: text("created_by").references(() => usersTable.id, { onDelete: "set null" }),
  platforms: text("platforms").notNull(),
  intervalMinutes: integer("interval_minutes").notNull(),
  enabled: boolean("enabled").notNull().default(true),
  lastRunAt: timestamp("last_run_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export type SyncSchedule = typeof syncSchedulesTable.$inferSelect;
