import { and, eq } from "drizzle-orm";
import type { Response } from "express";
import { db, tokensTable, type Token } from "@workspace/db";
import { getUsableToken } from "./tokenLifecycle.js";

/** Token of a platform inside one workspace (undefined when never connected). */
export async function getWorkspaceToken(
  workspaceId: string,
  platform: string,
): Promise<Token | undefined> {
  const [token] = await db
    .select()
    .from(tokensTable)
    .where(and(eq(tokensTable.workspaceId, workspaceId), eq(tokensTable.platform, platform)))
    .limit(1);
  return token;
}

export async function listWorkspaceTokens(workspaceId: string): Promise<Token[]> {
  return db.select().from(tokensTable).where(eq(tokensTable.workspaceId, workspaceId));
}

/**
 * Returns the usable token of the workspace for a platform, refreshing it on
 * use when needed (see `getUsableToken`). Otherwise answers and returns null:
 * - 404 `{ error: "not_connected", platform }` when there is no connected account;
 * - 409 `{ error: "needs_reconnect", platform, reason }` when the user must reconnect.
 */
export async function requireConnectedToken(
  workspaceId: string,
  platform: string,
  res: Response,
): Promise<Token | null> {
  const usable = await getUsableToken(workspaceId, platform);
  if (usable.kind === "not_connected") {
    res.status(404).json({ error: "not_connected", platform });
    return null;
  }
  if (usable.kind === "needs_reconnect") {
    res.status(409).json({ error: "needs_reconnect", platform, reason: usable.reason });
    return null;
  }
  return usable.token;
}
