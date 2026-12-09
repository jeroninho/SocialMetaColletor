import { and, eq } from "drizzle-orm";
import { db, workspaceMembersTable, type WorkspaceRole } from "@workspace/db";

const RANK: Record<WorkspaceRole, number> = { viewer: 1, editor: 2, owner: 3 };

export async function getMembershipRole(
  userId: string,
  workspaceId: string,
): Promise<WorkspaceRole | null> {
  const [row] = await db
    .select({ role: workspaceMembersTable.role })
    .from(workspaceMembersTable)
    .where(
      and(
        eq(workspaceMembersTable.userId, userId),
        eq(workspaceMembersTable.workspaceId, workspaceId),
      ),
    )
    .limit(1);
  return (row?.role as WorkspaceRole | undefined) ?? null;
}

export function roleAtLeast(role: WorkspaceRole, min: WorkspaceRole): boolean {
  return RANK[role] >= RANK[min];
}
