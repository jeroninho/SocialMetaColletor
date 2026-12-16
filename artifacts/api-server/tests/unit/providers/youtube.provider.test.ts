import { afterEach, describe, expect, it } from "vitest";
import {
  YouTubeProvider,
  YOUTUBE_ANALYTICS_SCOPE,
} from "../../../src/services/YouTubeProvider.js";
import { encryptToken } from "../../../src/utils/crypto.js";
import { HttpError } from "../../../src/utils/http.js";
import { installFetchMock } from "../../../src/test/fetchMock.js";

/**
 * Complementary scope-detection tests for YouTubeProvider. The deeper
 * data-fusion paths are covered in src/services/__tests__/YouTubeProvider.test.ts.
 */
describe("YouTubeProvider scope helpers", () => {
  const provider = new YouTubeProvider();

  it("hasAnalyticsScope detects the analytics scope only when present in the space-separated list", () => {
    expect(provider.hasAnalyticsScope(YOUTUBE_ANALYTICS_SCOPE)).toBe(true);
    expect(
      provider.hasAnalyticsScope(`openid email ${YOUTUBE_ANALYTICS_SCOPE}`),
    ).toBe(true);
    expect(
      provider.hasAnalyticsScope(`${YOUTUBE_ANALYTICS_SCOPE} https://www.googleapis.com/auth/youtube.readonly`),
    ).toBe(true);
    expect(provider.hasAnalyticsScope("openid")).toBe(false);
    expect(provider.hasAnalyticsScope(undefined)).toBe(false);
    expect(provider.hasAnalyticsScope(null)).toBe(false);
    expect(provider.hasAnalyticsScope("")).toBe(false);
  });

  describe("getRecentEngagement", () => {
    let restore: () => void = () => {};
    afterEach(() => restore());

    it("rejects (never returns placeholder data) when no token is supplied", async () => {
      const installed = installFetchMock({ routes: [] });
      restore = installed.restore;

      await expect(provider.getRecentEngagement("")).rejects.toThrow(/No YouTube access token/);
    });

    it("propagates upstream failures on the authenticated path so callers can react", async () => {
      const installed = installFetchMock({
        routes: [
          {
            match: () => true,
            respond: () => ({ status: 500, body: { error: "boom" } }),
          },
        ],
      });
      restore = installed.restore;

      const token = encryptToken("yt-token");
      await expect(provider.getRecentEngagement(token)).rejects.toThrow(/HTTP 500/);
    });

    it("returns an empty engagement set when the uploads playlist has no items", async () => {
      const installed = installFetchMock({
        routes: [
          {
            match: (url) => url.includes("youtube/v3/channels"),
            respond: () => ({ body: { items: [{ id: "UC1", contentDetails: { relatedPlaylists: { uploads: "UU1" } } }] } }),
          },
          {
            match: (url) => url.includes("youtube/v3/playlistItems"),
            respond: () => ({ body: { items: [] } }),
          },
        ],
      });
      restore = installed.restore;

      const token = encryptToken("yt-token-2");
      const result = await provider.getRecentEngagement(token);
      expect(result.videos).toEqual([]);
      expect(result.totalEngagement).toBe(0);
      expect(result.averageEngagementRate).toBe(0);
    });

    it("returns an empty set when the channel has no uploads playlist or it does not exist yet (404)", async () => {
      const installed = installFetchMock({
        routes: [
          {
            match: (url) => url.includes("youtube/v3/channels"),
            respond: () => ({ body: { items: [{ id: "UC1", contentDetails: { relatedPlaylists: { uploads: "UU1" } } }] } }),
          },
          {
            match: (url) => url.includes("youtube/v3/playlistItems"),
            respond: () => ({ status: 404, body: { error: { code: 404, errors: [{ reason: "playlistNotFound" }] } } }),
          },
        ],
      });
      restore = installed.restore;

      const result = await provider.getRecentEngagement(encryptToken("yt-token-3"));
      expect(result.videos).toEqual([]);
    });

    it("lists recent videos via the uploads playlist (1-unit calls) and never calls search.list (100 units)", async () => {
      const installed = installFetchMock({
        routes: [
          {
            match: (url) => url.includes("youtube/v3/channels"),
            respond: () => ({ body: { items: [{ id: "UC1", contentDetails: { relatedPlaylists: { uploads: "UU1" } } }] } }),
          },
          {
            match: (url) => url.includes("youtube/v3/playlistItems"),
            respond: () => ({ body: { items: [{ contentDetails: { videoId: "v2" } }, { contentDetails: { videoId: "v1" } }] } }),
          },
          {
            match: (url) => url.includes("youtube/v3/videos"),
            respond: () => ({
              body: {
                items: [
                  { id: "v2", snippet: { title: "B", publishedAt: "2025-01-02T00:00:00Z" }, statistics: { viewCount: "200", likeCount: "20", commentCount: "5" } },
                  { id: "v1", snippet: { title: "A", publishedAt: "2025-01-01T00:00:00Z" }, statistics: { viewCount: "100", likeCount: "10", commentCount: "5" } },
                ],
              },
            }),
          },
          { match: (url) => url.includes("youtube/v3/search"), respond: () => ({ status: 500, body: {} }) },
        ],
      });
      restore = installed.restore;

      const result = await provider.getRecentEngagement(encryptToken("yt-token-4"), 5);
      expect(result.videos.map((v) => v.videoId)).toEqual(["v2", "v1"]);
      expect(result.totalEngagement).toBe(40);
      const urls = installed.calls.map((c) => c.url);
      expect(urls.some((u) => u.includes("youtube/v3/search"))).toBe(false);
      const playlistCall = urls.find((u) => u.includes("youtube/v3/playlistItems"))!;
      expect(playlistCall).toContain("playlistId=UU1");
      expect(playlistCall).toContain("maxResults=5");
    });
  });

  describe("401 path surfaces typed HttpError", () => {
    let restore: () => void = () => {};
    afterEach(() => restore());

    it("getChannelStats throws HttpError with status=401 when the bearer is rejected", async () => {
      const installed = installFetchMock({
        routes: [
          {
            match: (url) => url.includes("youtube/v3/channels"),
            respond: () => ({ status: 401, body: { error: { code: 401, message: "Invalid Credentials" } } }),
          },
        ],
      });
      restore = installed.restore;

      const err = await provider.getChannelStats(encryptToken("yt-expired")).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(HttpError);
      expect((err as HttpError).status).toBe(401);
      expect((err as HttpError).name).toBe("HttpError");
    });

    it("getRecentEngagement throws HttpError on 401 (not a generic Error)", async () => {
      const installed = installFetchMock({
        routes: [
          { match: () => true, respond: () => ({ status: 401, body: { error: { code: 401 } } }) },
        ],
      });
      restore = installed.restore;

      const err = await provider.getRecentEngagement(encryptToken("yt-revoked")).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(HttpError);
      expect((err as HttpError).status).toBe(401);
    });

    it("getChannelAnalytics degrades to available=false on 401 (graceful fallback)", async () => {
      const installed = installFetchMock({
        routes: [
          {
            match: (url) => url.includes("youtubeanalytics.googleapis.com"),
            respond: () => ({ status: 401, body: {} }),
          },
        ],
      });
      restore = installed.restore;

      const result = await provider.getChannelAnalytics(
        encryptToken("yt-revoked-analytics"),
        YOUTUBE_ANALYTICS_SCOPE,
        28,
      );
      expect(result.available).toBe(false);
      expect(result.views).toBe(0);
    });
  });
});
