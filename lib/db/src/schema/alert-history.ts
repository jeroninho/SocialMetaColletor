import { pgTable, serial, text, integer, timestamp } from "drizzle-orm/pg-core";
import { alertRulesTable } from "./alert-rules";
import { workspacesTable } from "./workspaces";

export const alertHistoryTable = pgTable("alert_history", {
  id: serial("id").primaryKey(),
  workspaceId: text("workspace_id").notNull().references(() => workspacesTable.id, { onDelete: "cascade" }),
  ruleId: integer("rule_id").notNull().references(() => alertRulesTable.id, { onDelete: "cascade" }),
  ruleName: text("rule_name").notNull(),
  platform: text("platform").notNull(),
  metric: text("metric").notNull(),
  currentValue: integer("current_value").notNull(),
  threshold: integer("threshold").notNull(),
  channel: text("channel").notNull(),
  status: text("status").notNull().default("sent"),
  sentAt: timestamp("sent_at").notNull().defaultNow(),
});

export type AlertHistory = typeof alertHistoryTable.$inferSelect;
