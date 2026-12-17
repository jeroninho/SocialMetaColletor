import { pgTable, serial, text, timestamp, boolean, integer, unique } from "drizzle-orm/pg-core";
import { workspacesTable } from "./workspaces";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const tokensTable = pgTable("tokens", {
  id: serial("id").primaryKey(),
  workspaceId: text("workspace_id").notNull().references(() => workspacesTable.id, { onDelete: "cascade" }),
  platform: text("platform").notNull(),
  externalAccountId: text("external_account_id"),
  accountName: text("account_name").notNull(),
  accessToken: text("access_token").notNull(),
  refreshToken: text("refresh_token"),
  connected: boolean("connected").notNull().default(true),
  connectedAt: timestamp("connected_at").notNull().defaultNow(),
  expiresAt: timestamp("expires_at"),
  scope: text("scope"),
  status: text("status").notNull().default("active"),
  statusReason: text("status_reason"),
  lastRefreshedAt: timestamp("last_refreshed_at"),
  refreshFailures: integer("refresh_failures").notNull().default(0),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => [
  unique("tokens_workspace_platform_unique").on(table.workspaceId, table.platform),
]);

export const insertTokenSchema = createInsertSchema(tokensTable).omit({ id: true, createdAt: true, updatedAt: true });
export type InsertToken = z.infer<typeof insertTokenSchema>;
export type Token = typeof tokensTable.$inferSelect;
