import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chainOf, insertChain } from "../../utils/db-chain.js";

const state = {
  tokens: new Map<string, Record<string, unknown>>(),
  inserted: [] as Record<string, unknown>[],
  schedule: null as Record<string, unknown> | null,
  updated: 0,
};

vi.mock("@workspace/db", async () => {
  const actual = await vi.importActual<typeof import("@workspace/db")>("@workspace/db");
  return {
    ...actual,
    db: {
      select: () => chainOf(state.schedule ? [state.schedule] : []),
      insert: () => insertChain((rows) => { state.inserted.push(...rows); return rows; }),
      update: () => ({ set: () => ({ where: async () => { state.updated += 1; return []; } }) }),
    },
  };
});

vi.mock("../../../src/services/workspaceData.js", () => ({
  getWorkspaceToken: vi.fn(async (_ws: string, platform: string) => state.tokens.get(platform)),
  listWorkspaceTokens: vi.fn(async () => []),
}));

const ytEngagement = vi.fn();
vi.mock("../../../src/services/YouTubeProvider.js", () => ({
  YouTubeProvider: vi.fn(function YT() {
    return {
      getRecentEngagement: ytEngagement,
      getChannelAnalytics: vi.fn(async () => ({ available: false })),
    };
  }),
}));
vi.mock("../../../src/services/MetaProvider.js", () => ({
  MetaProvider: vi.fn(function MP() {
    return {
      getInstagramRecentEngagement: vi.fn(async () => ({ posts: [] })),
      getFacebookRecentEngagement: vi.fn(async () => ({
        posts: [{ postId: "p1", caption: "hi", likes: 2, comments: 1, shares: 1, reach: 100 }],
      })),
    };
  }),
}));

import { syncWorkspace } from "../../../src/services/syncRunner.js";

beforeEach(() => {
  state.tokens.clear();
  state.inserted = [];
  state.schedule = null;
  state.updated = 0;
  ytEngagement.mockReset();
});
afterEach(() => vi.useRealTimers());

describe("syncWorkspace", () => {
  it("reports not_connected and inserts nothing when there is no token", async () => {
    const results = await syncWorkspace("ws-a", ["youtube"]);
    expect(results).toEqual([{ platform: "youtube", status: "not_connected", inserted: 0 }]);
    expect(state.inserted).toHaveLength(0);
  });

  it("writes every metadata row with the workspaceId", async () => {
    state.tokens.set("youtube", { connected: true, accessToken: "t", scope: null });
    ytEngagement.mockResolvedValue({ videos: [{ videoId: "v1", title: "T", views: 10, likes: 1, comments: 1 }] });
    const results = await syncWorkspace("ws-a", ["youtube"]);
    expect(results).toEqual([{ platform: "youtube", status: "synced", inserted: 1 }]);
    expect(state.inserted[0]).toMatchObject({ workspaceId: "ws-a", platform: "youtube", contentId: "v1" });
  });

  it("marks a provider error as failed and keeps syncing the other platforms", async () => {
    state.tokens.set("youtube", { connected: true, accessToken: "t", scope: null });
    state.tokens.set("facebook", { connected: true, accessToken: "t", scope: null });
    ytEngagement.mockRejectedValue(new Error("quota exceeded"));
    const results = await syncWorkspace("ws-b", ["youtube", "facebook"]);
    expect(results[0]).toEqual({ platform: "youtube", status: "failed", inserted: 0, error: "quota exceeded" });
    expect(results[1]).toEqual({ platform: "facebook", status: "synced", inserted: 1 });
    expect(state.inserted).toHaveLength(1);
    expect(state.inserted[0]).toMatchObject({ workspaceId: "ws-b", platform: "facebook" });
  });
});

describe("scheduler timer", () => {
  it("fires syncWorkspace with the schedule's workspace_id and updates lastRunAt", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const runner = await import("../../../src/services/syncRunner.js");
    const spy = vi.spyOn(runner, "syncWorkspace").mockResolvedValue([]);
    state.schedule = { id: 7, workspaceId: "ws-sched", enabled: true, intervalMinutes: 10, platforms: "youtube" };
    const { rehydrateSchedules, activeTimers } = await import("../../../src/routes/scheduler.js");
    await rehydrateSchedules();
    expect(activeTimers.has(7)).toBe(true);
    await vi.advanceTimersByTimeAsync(10 * 60 * 1000);
    expect(spy).toHaveBeenCalledWith("ws-sched", ["youtube"]);
    expect(state.updated).toBe(1);
    vi.clearAllTimers();
  });
});
