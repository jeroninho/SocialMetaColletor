import { pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { workspacesTable } from "./workspaces";

export const OAUTH_FLOW_KINDS = ["nonce", "state"] as const;
export type OauthFlowKind = typeof OAUTH_FLOW_KINDS[number];

export const oauthFlowsTable = pgTable("oauth_flows", {
  id: text("id").primaryKey(),
  kind: text("kind").notNull(), // "nonce" | "state"
  platform: text("platform"),
  userId: text("user_id").notNull(),
  workspaceId: text("workspace_id").notNull().references(() => workspacesTable.id, { onDelete: "cascade" }),
  codeVerifier: text("code_verifier"), // stored encrypted (encryptToken)
  expiresAt: timestamp("expires_at").notNull(),
  consumedAt: timestamp("consumed_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export type OauthFlow = typeof oauthFlowsTable.$inferSelect;
