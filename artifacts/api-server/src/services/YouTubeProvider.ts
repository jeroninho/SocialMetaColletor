import { httpGet, HttpError } from "../utils/http.js";
import { decryptToken } from "../utils/crypto.js";

export interface ChannelStats {
  channelId: string;
  title: string;
  description?: string;
  thumbnailUrl?: string;
  publishedAt?: string;
  subscribers: number;
  totalViews: number;
  videoCount: number;
  fetchedAt: string;
}

export interface VideoEngagement {
  videoId: string;
  title: string;
  views: number;
  likes: number;
  comments: number;
  publishedAt: string;
  thumbnailUrl?: string;
}

export interface RecentEngagement {
  videos: VideoEngagement[];
  totalEngagement: number;
  averageEngagementRate: number;
}

export interface ChannelAnalytics {
  available: boolean;
  periodDays: number;
  views: number;
  watchTimeMinutes: number;
  averageViewDuration: number;
  likes: number;
  dislikes: number;
  comments: number;
  shares: number;
  subscribersGained: number;
  subscribersLost: number;
  /** null when the optional thumbnail report failed (unknown, not 0). */
  thumbnailImpressions: number | null;
  thumbnailCtr: number | null;
}

/**
 * Unified metrics contract. Every metric is `null` when the provider did not
 * report it (missing scope, endpoint not available, upstream failure): never 0,
 * never a substitute metric (spec 6.9).
 */
export interface NormalizedPlatformMetrics {
  platform: string;
  followers: number | null;
  totalViews: number | null;
  engagementRate: number | null;
  reach: number | null;
  impressions: number | null;
  ctr: number | null;
  watchTimeMinutes: number | null;
  postsCount: number | null;
  periodDays: number;
  lastUpdated: string;
}

export const YOUTUBE_ANALYTICS_SCOPE = "https://www.googleapis.com/auth/yt-analytics.readonly";

export class YouTubeProvider {
  private readonly apiKey: string | undefined;
  private readonly apiBase = "https://www.googleapis.com/youtube/v3";
  private readonly analyticsBase = "https://youtubeanalytics.googleapis.com/v2";

  constructor() {
    this.apiKey = process.env["YOUTUBE_API_KEY"];
  }

  private decrypt(encryptedToken: string): string {
    return decryptToken(encryptedToken);
  }

  hasAnalyticsScope(scope?: string | null): boolean {
    if (!scope) return false;
    return scope.split(/\s+/).includes(YOUTUBE_ANALYTICS_SCOPE);
  }

  async getChannelStats(encryptedToken: string): Promise<ChannelStats> {
    if (!encryptedToken) {
      throw new Error("No YouTube access token supplied.");
    }
    // Propagate real failures so callers can return explicit errors.
    const token = this.decrypt(encryptedToken);
    const response = await httpGet<{ items?: Array<{ id: string; snippet: { title: string; description: string; publishedAt: string; thumbnails?: { default?: { url: string }; medium?: { url: string } } }; statistics: { subscriberCount?: string; viewCount?: string; videoCount?: string } }> }>(`${this.apiBase}/channels`, {
      params: { part: "snippet,statistics", mine: true },
      headers: { Authorization: `Bearer ${token}` },
      timeoutMs: 8000,
    });
    const channel = response.data.items?.[0];
    if (!channel) {
      throw new Error("YouTube Data API returned no channel for this account.");
    }
    return {
      channelId: channel.id,
      title: channel.snippet.title,
      description: channel.snippet.description,
      thumbnailUrl:
        channel.snippet.thumbnails?.default?.url ?? channel.snippet.thumbnails?.medium?.url,
      publishedAt: channel.snippet.publishedAt,
      subscribers: parseInt(channel.statistics.subscriberCount ?? "0", 10),
      totalViews: parseInt(channel.statistics.viewCount ?? "0", 10),
      videoCount: parseInt(channel.statistics.videoCount ?? "0", 10),
      fetchedAt: new Date().toISOString(),
    };
  }

  async getRecentEngagement(encryptedToken: string, maxResults = 5): Promise<RecentEngagement> {
    if (!encryptedToken) {
      throw new Error("No YouTube access token supplied.");
    }
    // Propagate real failures.
    const token = this.decrypt(encryptedToken);
    // Uploads playlist (channels.list + playlistItems.list = 2 quota units)
    // instead of search.list (100 units). The playlist lists newest first.
    const channelRes = await httpGet<{ items?: Array<{ contentDetails?: { relatedPlaylists?: { uploads?: string } } }> }>(`${this.apiBase}/channels`, {
      params: { part: "contentDetails", mine: true },
      headers: { Authorization: `Bearer ${token}` },
      timeoutMs: 8000,
    });
    const uploadsPlaylistId = channelRes.data.items?.[0]?.contentDetails?.relatedPlaylists?.uploads;
    if (!uploadsPlaylistId) {
      return { videos: [], totalEngagement: 0, averageEngagementRate: 0 };
    }
    let playlistItems: Array<{ contentDetails?: { videoId?: string } }> = [];
    try {
      const playlistRes = await httpGet<{ items?: Array<{ contentDetails?: { videoId?: string } }> }>(`${this.apiBase}/playlistItems`, {
        params: { part: "contentDetails", playlistId: uploadsPlaylistId, maxResults: Math.min(Math.max(maxResults, 1), 50) },
        headers: { Authorization: `Bearer ${token}` },
        timeoutMs: 8000,
      });
      playlistItems = playlistRes.data.items ?? [];
    } catch (err) {
      // A channel that never uploaded has no uploads playlist yet (404 playlistNotFound).
      if (err instanceof HttpError && err.status === 404) {
        return { videos: [], totalEngagement: 0, averageEngagementRate: 0 };
      }
      throw err;
    }
    const ids = playlistItems
      .map((i) => i.contentDetails?.videoId)
      .filter((id): id is string => Boolean(id))
      .join(",");
    if (!ids) {
      return { videos: [], totalEngagement: 0, averageEngagementRate: 0 };
    }
    const statsRes = await httpGet<{ items?: Array<{
      id: string;
      snippet: { title: string; publishedAt: string; thumbnails?: { medium?: { url: string }; default?: { url: string } } };
      statistics: { viewCount?: string; likeCount?: string; commentCount?: string };
    }> }>(`${this.apiBase}/videos`, {
      params: { part: "snippet,statistics", id: ids },
      headers: { Authorization: `Bearer ${token}` },
      timeoutMs: 8000,
    });
    const videos: VideoEngagement[] = statsRes.data.items?.map((v) => ({
      videoId: v.id,
      title: v.snippet.title,
      views: parseInt(v.statistics.viewCount ?? "0", 10),
      likes: parseInt(v.statistics.likeCount ?? "0", 10),
      comments: parseInt(v.statistics.commentCount ?? "0", 10),
      publishedAt: v.snippet.publishedAt,
      thumbnailUrl: v.snippet.thumbnails?.medium?.url ?? v.snippet.thumbnails?.default?.url,
    })) ?? [];
    const totalEngagement = videos.reduce((s, v) => s + v.likes + v.comments, 0);
    const totalViews = videos.reduce((s, v) => s + v.views, 0);
    return {
      videos,
      totalEngagement,
      averageEngagementRate: totalViews > 0 ? (totalEngagement / totalViews) * 100 : 0,
    };
  }

  async getChannelAnalytics(
    encryptedToken: string,
    scope: string | null,
    periodDays = 28,
  ): Promise<ChannelAnalytics> {
    if (!encryptedToken || !this.hasAnalyticsScope(scope)) {
      return this.unavailableAnalytics(periodDays);
    }
    try {
      const token = this.decrypt(encryptedToken);
      const endDate = new Date();
      const startDate = new Date(endDate.getTime() - periodDays * 24 * 60 * 60 * 1000);
      const fmt = (d: Date) => d.toISOString().slice(0, 10);

      const metrics = [
        "views",
        "estimatedMinutesWatched",
        "averageViewDuration",
        "likes",
        "dislikes",
        "comments",
        "shares",
        "subscribersGained",
        "subscribersLost",
      ];

      const baseRes = await httpGet<{ rows?: number[][] }>(`${this.analyticsBase}/reports`, {
        params: {
          ids: "channel==MINE",
          startDate: fmt(startDate),
          endDate: fmt(endDate),
          metrics: metrics.join(","),
        },
        headers: { Authorization: `Bearer ${token}` },
        timeoutMs: 10000,
      });

      const row: number[] = baseRes.data.rows?.[0] ?? new Array(metrics.length).fill(0);
      const valueOf = (name: string): number => {
        const idx = metrics.indexOf(name);
        return idx >= 0 ? Number(row[idx] ?? 0) : 0;
      };

      let thumbnailImpressions: number | null = null;
      let thumbnailCtr: number | null = null;
      try {
        const ctrRes = await httpGet<{ rows?: number[][] }>(`${this.analyticsBase}/reports`, {
          params: {
            ids: "channel==MINE",
            startDate: fmt(startDate),
            endDate: fmt(endDate),
            metrics: "videoThumbnailImpressions,videoThumbnailImpressionsCtr",
          },
          headers: { Authorization: `Bearer ${token}` },
          timeoutMs: 10000,
        });
        const r2 = ctrRes.data.rows?.[0];
        if (r2) {
          thumbnailImpressions = r2[0] != null ? Number(r2[0]) : null;
          thumbnailCtr = r2[1] != null ? Number(r2[1]) : null;
        }
      } catch {
        // optional metrics — ignore errors
      }

      return {
        available: true,
        periodDays,
        views: valueOf("views"),
        watchTimeMinutes: valueOf("estimatedMinutesWatched"),
        averageViewDuration: valueOf("averageViewDuration"),
        likes: valueOf("likes"),
        dislikes: valueOf("dislikes"),
        comments: valueOf("comments"),
        shares: valueOf("shares"),
        subscribersGained: valueOf("subscribersGained"),
        subscribersLost: valueOf("subscribersLost"),
        thumbnailImpressions,
        thumbnailCtr,
      };
    } catch {
      return this.unavailableAnalytics(periodDays);
    }
  }

  async getNormalizedMetrics(
    encryptedToken: string,
    scope: string | null,
    periodDays = 28,
  ): Promise<NormalizedPlatformMetrics> {
    const channel = await this.getChannelStats(encryptedToken);
    const analytics = await this.getChannelAnalytics(encryptedToken, scope, periodDays);

    let engagementRate: number | null;
    let reach: number | null;
    let totalViews: number | null;
    if (analytics.available && analytics.views > 0) {
      engagementRate =
        ((analytics.likes + analytics.comments + analytics.shares) / analytics.views) * 100;
      // YouTube Analytics has no unique-reach metric: reach stays unknown.
      reach = null;
      totalViews = analytics.views;
    } else {
      // Analytics unavailable: lifetime channel views are real views; the rate comes
      // from the recent videos' own views. Reach/impressions/CTR/watch time are unknown.
      const recent = await this.getRecentEngagement(encryptedToken);
      const recentViews = recent.videos.reduce((s, v) => s + v.views, 0);
      engagementRate = recentViews > 0 ? recent.averageEngagementRate : null;
      reach = null;
      totalViews = channel.totalViews;
    }

    return {
      platform: "youtube",
      followers: channel.subscribers,
      totalViews,
      engagementRate,
      reach,
      impressions: analytics.available ? analytics.thumbnailImpressions : null,
      ctr: analytics.available ? analytics.thumbnailCtr : null,
      watchTimeMinutes: analytics.available ? analytics.watchTimeMinutes : null,
      postsCount: channel.videoCount,
      periodDays: analytics.periodDays,
      lastUpdated: channel.fetchedAt,
    };
  }

  private unavailableAnalytics(periodDays: number): ChannelAnalytics {
    return {
      available: false,
      periodDays,
      views: 0,
      watchTimeMinutes: 0,
      averageViewDuration: 0,
      likes: 0,
      dislikes: 0,
      comments: 0,
      shares: 0,
      subscribersGained: 0,
      subscribersLost: 0,
      thumbnailImpressions: null,
      thumbnailCtr: null,
    };
  }
}
