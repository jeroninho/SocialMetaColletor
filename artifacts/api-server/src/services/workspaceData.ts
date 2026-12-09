import { and, eq } from "drizzle-orm";
import type { Response } from "express";
import { db, tokensTable, type Token } from "@workspace/db";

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
 * Returns the usable (connected, with access token) token of the workspace for
 * a platform. Otherwise answers 404 `not_connected` and returns null.
 */
export async function requireConnectedToken(
  workspaceId: string,
  platform: string,
  res: Response,
): Promise<Token | null> {
  const token = await getWorkspaceToken(workspaceId, platform);
  if (!token?.connected || !token.accessToken) {
    res.status(404).json({ error: "not_connected", platform });
    return null;
  }
  return token;
}
