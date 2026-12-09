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
  views: integer("views").notNull().default(0),
  likes: integer("likes").notNull().default(0),
  comments: integer("comments").notNull().default(0),
  shares: integer("shares").notNull().default(0),
  impressions: integer("impressions").notNull().default(0),
  reach: integer("reach").notNull().default(0),
  engagementRate: real("engagement_rate").notNull().default(0),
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
