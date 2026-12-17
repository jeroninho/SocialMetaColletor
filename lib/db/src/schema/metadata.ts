import { pgTable, serial, text, timestamp, integer, real, index } from "drizzle-orm/pg-core";
import { workspacesTable } from "./workspaces";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const metadataTable = pgTable("metadata", {
  id: serial("id").primaryKey(),
  workspaceId: text("workspace_id").notNull().references(() => workspacesTable.id, { onDelete: "cascade" }),
  platform: text("platform").notNull(),
  contentType: text("content_type").notNull(),
  contentId: text("content_id").notNull(),
  title: text("title"),
  // Metric columns are nullable: null = the provider did not report the value (never stored as 0).
  views: integer("views"),
  likes: integer("likes"),
  comments: integer("comments"),
  shares: integer("shares"),
  impressions: integer("impressions"),
  reach: integer("reach"),
  engagementRate: real("engagement_rate"),
  thumbnailUrl: text("thumbnail_url"),
  publishedAt: timestamp("published_at"),
  collectedAt: timestamp("collected_at").notNull().defaultNow(),
  rawData: text("raw_data"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => [
  index("metadata_workspace_platform_collected_idx").on(table.workspaceId, table.platform, table.collectedAt),
]);

export const insertMetadataSchema = createInsertSchema(metadataTable).omit({ id: true, createdAt: true });
export type InsertMetadata = z.infer<typeof insertMetadataSchema>;
export type Metadata = typeof metadataTable.$inferSelect;
