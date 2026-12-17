import type { WorkspaceRole } from "@workspace/db";

/** Fake memberships consulted by the mocked getMembershipRole (integration-setup). Key: `${userId}:${workspaceId}`. */
export const testMemberships = new Map<string, WorkspaceRole>();

export function registerMembership(userId: string, workspaceId: string, role: WorkspaceRole): void {
  testMemberships.set(`${userId}:${workspaceId}`, role);
}
