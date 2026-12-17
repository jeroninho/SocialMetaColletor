import { afterEach, vi } from "vitest";
import { testMemberships } from "../utils/memberships.js";

// Fake memberships first; fall back to the real (DB) implementation when absent.
vi.mock("../../src/services/membership.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/services/membership.js")>();
  const { testMemberships } = await import("../utils/memberships.js");
  return {
    ...actual,
    getMembershipRole: async (userId: string, workspaceId: string) =>
      testMemberships.get(`${userId}:${workspaceId}`) ?? actual.getMembershipRole(userId, workspaceId),
  };
});

afterEach(() => {
  testMemberships.clear();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});
