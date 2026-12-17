import { Router } from "express";
import { httpGet, LINK_PREVIEW_MAX_RESPONSE_BYTES, ResponseTooLargeError } from "../utils/http.js";
import { extractMetaTags } from "../utils/meta-tags.js";
import { desc, eq } from "drizzle-orm";
import { db, fetchHistoryTable } from "@workspace/db";
import {
  FetchMetadataFromUrlBody,
  ListFetchHistoryQueryParams,
} from "@workspace/api-zod";
import { requireRole } from "../middleware/workspace.js";

const router = Router();

type Platform = "youtube" | "tiktok" | "instagram" | "facebook" | "twitter";

interface NormalizedMetadata {
  platform: Platform;
  url: string;
  title: string;
  author: string;
  description?: string;
  thumbnailUrl?: string;
  views?: number;
  likes?: number;
  comments?: number;
  shares?: number;
  publishedAt?: string;
  duration?: string;
  tags?: string[];
}

const PLATFORM_HOSTNAMES: Record<Platform, string[]> = {
  youtube: ["youtube.com", "youtu.be"],
  tiktok: ["tiktok.com"],
  instagram: ["instagram.com"],
  facebook: ["facebook.com", "fb.com", "fb.watch"],
  twitter: ["twitter.com", "x.com"],
};

function detectPlatform(url: string): Platform | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }

  if (parsed.protocol !== "https:") return null;

  const hostname = parsed.hostname.toLowerCase();
  for (const [platform, domains] of Object.entries(PLATFORM_HOSTNAMES) as [Platform, string[]][]) {
    for (const domain of domains) {
      if (hostname === domain || hostname.endsWith(`.${domain}`)) {
        return platform;
      }
    }
  }
  return null;
}

function extractYoutubeVideoId(url: string): string | null {
  const patterns = [
    /youtube\.com\/watch\?v=([^&]+)/,
    /youtu\.be\/([^?]+)/,
    /youtube\.com\/shorts\/([^?]+)/,
    /youtube\.com\/embed\/([^?]+)/,
  ];
  for (const pattern of patterns) {
    const match = url.match(pattern);
    if (match) return match[1];
  }
  return null;
}

function parseNumber(val: string | undefined): number | undefined {
  if (!val) return undefined;
  const cleaned = val.replace(/[^0-9.KMBkmb]/g, "");
  if (!cleaned) return undefined;
  const lower = cleaned.toLowerCase();
  if (lower.endsWith("k")) return Math.round(parseFloat(lower) * 1000);
  if (lower.endsWith("m")) return Math.round(parseFloat(lower) * 1_000_000);
  if (lower.endsWith("b")) return Math.round(parseFloat(lower) * 1_000_000_000);
  const n = parseInt(cleaned.replace(/,/g, ""), 10);
  return isNaN(n) ? undefined : n;
}

async function fetchViaOpenGraph(url: string, platform: Platform): Promise<NormalizedMetadata> {
  const response = await httpGet<string>(url, {
    headers: {
      "User-Agent":
        "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
      Accept: "text/html,application/xhtml+xml",
    },
    timeoutMs: 10000,
    maxBytes: LINK_PREVIEW_MAX_RESPONSE_BYTES,
    redirect: "error",
  });

  const html = response.data;
  const tags = extractMetaTags(html);

  const og = (prop: string) => tags.og.get(prop);
  const tw = (name: string) => tags.twitter.get(name);
  const meta = (name: string) => tags.meta.get(name) ?? tags.itemprop.get(name);

  const title = og("title") || tw("title") || tags.title || "Untitled";
  const author =
    og("site_name") ||
    tw("site") ||
    meta("author") ||
    platform;
  const description = og("description") || tw("description") || meta("description") || "";
  const thumbnailUrl = og("image") || tw("image") || "";
  const publishedAt =
    meta("datePublished") || meta("publishedTime") || og("article:published_time") || undefined;

  return {
    platform,
    url,
    title: title.trim(),
    author: author.trim(),
    description: description.trim(),
    thumbnailUrl: thumbnailUrl.trim() || undefined,
    publishedAt: publishedAt ? new Date(publishedAt).toISOString() : undefined,
  };
}

async function fetchYoutubeMetadata(url: string): Promise<NormalizedMetadata> {
  const videoId = extractYoutubeVideoId(url);
  const apiKey = process.env["YOUTUBE_API_KEY"];

  if (videoId && apiKey) {
    try {
      const apiUrl = `https://www.googleapis.com/youtube/v3/videos?part=snippet,statistics,contentDetails&id=${videoId}&key=${apiKey}`;
      const response = await httpGet<{ items?: Array<{ snippet: { title: string; channelTitle: string; description: string; thumbnails?: { maxres?: { url: string }; high?: { url: string } }; publishedAt: string; tags?: string[] }; statistics: { viewCount?: string; likeCount?: string; commentCount?: string }; contentDetails: { duration: string } }> }>(apiUrl, { timeoutMs: 8000 });
      const item = response.data?.items?.[0];
      if (item) {
        const snippet = item.snippet;
        const stats = item.statistics;
        const details = item.contentDetails;
        return {
          platform: "youtube",
          url,
          title: snippet?.title ?? "Unknown",
          author: snippet?.channelTitle ?? "Unknown",
          description: snippet?.description ?? "",
          thumbnailUrl: snippet?.thumbnails?.maxres?.url || snippet?.thumbnails?.high?.url,
          views: parseInt(stats?.viewCount ?? "0", 10),
          likes: parseInt(stats?.likeCount ?? "0", 10),
          comments: parseInt(stats?.commentCount ?? "0", 10),
          publishedAt: snippet?.publishedAt,
          duration: details?.duration,
          tags: snippet?.tags?.slice(0, 10) ?? [],
        };
      }
    } catch {
      // fall through to scraping
    }
  }

  // Fallback: oembed
  try {
    const oembed = await httpGet<{ title?: string; author_name?: string; thumbnail_url?: string }>(
      `https://www.youtube.com/oembed?url=${encodeURIComponent(url)}&format=json`,
      { timeoutMs: 8000 }
    );
    const data = oembed.data;
    return {
      platform: "youtube",
      url,
      title: data.title ?? "Unknown",
      author: data.author_name ?? "Unknown",
      thumbnailUrl: data.thumbnail_url,
    };
  } catch {
    return fetchViaOpenGraph(url, "youtube");
  }
}

async function fetchTikTokMetadata(url: string): Promise<NormalizedMetadata> {
  try {
    const oembed = await httpGet<{
      title?: string;
      author_name?: string;
      author_url?: string;
      thumbnail_url?: string;
    }>(`https://www.tiktok.com/oembed?url=${encodeURIComponent(url)}`, { timeoutMs: 10000 });
    const data = oembed.data;
    return {
      platform: "tiktok",
      url,
      title: data.title ?? "TikTok video",
      author: data.author_name ?? "Unknown",
      thumbnailUrl: data.thumbnail_url,
    };
  } catch {
    return fetchViaOpenGraph(url, "tiktok");
  }
}

async function fetchInstagramMetadata(url: string): Promise<NormalizedMetadata> {
  try {
    const oembed = await httpGet<{ title?: string; author_name?: string; thumbnail_url?: string }>(
      `https://graph.facebook.com/v18.0/instagram_oembed?url=${encodeURIComponent(url)}&access_token=${process.env["INSTAGRAM_ACCESS_TOKEN"] ?? ""}`,
      { timeoutMs: 8000 }
    );
    const data = oembed.data;
    return {
      platform: "instagram",
      url,
      title: data.title ?? "Instagram post",
      author: data.author_name ?? "Unknown",
      thumbnailUrl: data.thumbnail_url,
    };
  } catch {
    return fetchViaOpenGraph(url, "instagram");
  }
}

async function fetchFacebookMetadata(url: string): Promise<NormalizedMetadata> {
  return fetchViaOpenGraph(url, "facebook");
}

async function fetchTwitterMetadata(url: string): Promise<NormalizedMetadata> {
  try {
    const oembed = await httpGet<{ html?: string; author_name?: string; url?: string }>(
      `https://publish.twitter.com/oembed?url=${encodeURIComponent(url)}&format=json`,
      { timeoutMs: 8000 }
    );
    const data = oembed.data;
    const match = data.html?.match(/<p[^>]*>(.*?)<\/p>/s);
    const title = match ? match[1].replace(/<[^>]+>/g, "").trim() : "Tweet";
    return {
      platform: "twitter",
      url,
      title: title.slice(0, 200),
      author: data.author_name ?? "Unknown",
    };
  } catch {
    return fetchViaOpenGraph(url, "twitter");
  }
}

router.post("/fetch-metadata", requireRole("editor"), async (req, res) => {
  const parsed = FetchMetadataFromUrlBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "invalid_request", message: "A valid URL is required." });
    return;
  }

  const { url } = parsed.data;
  const platform = detectPlatform(url);

  if (!platform) {
    res.status(400).json({
      error: "unsupported_platform",
      message: "URL not recognized. Supported: YouTube, TikTok, Instagram, Facebook, X/Twitter. Only HTTPS URLs are accepted.",
    });
    return;
  }

  try {
    let metadata: NormalizedMetadata;
    switch (platform) {
      case "youtube":
        metadata = await fetchYoutubeMetadata(url);
        break;
      case "tiktok":
        metadata = await fetchTikTokMetadata(url);
        break;
      case "instagram":
        metadata = await fetchInstagramMetadata(url);
        break;
      case "facebook":
        metadata = await fetchFacebookMetadata(url);
        break;
      case "twitter":
        metadata = await fetchTwitterMetadata(url);
        break;
    }

    const [saved] = await db
      .insert(fetchHistoryTable)
      .values({
        workspaceId: req.workspace!.id,
        createdBy: req.user!.sub,
        platform: metadata.platform,
        url: metadata.url,
        title: metadata.title,
        author: metadata.author,
        description: metadata.description,
        thumbnailUrl: metadata.thumbnailUrl,
        // Unknown counts are stored as null (explicit: omitting them would apply the column DEFAULT 0).
        views: metadata.views ?? null,
        likes: metadata.likes ?? null,
        comments: metadata.comments ?? null,
        shares: metadata.shares ?? null,
        duration: metadata.duration,
        tags: metadata.tags ? metadata.tags.join(",") : undefined,
        publishedAt: metadata.publishedAt ? new Date(metadata.publishedAt) : undefined,
      })
      .returning({ id: fetchHistoryTable.id });

    res.json({ ...metadata, historyId: saved?.id });
  } catch (err) {
    if (err instanceof ResponseTooLargeError) {
      req.log.warn({ err, url }, "Upstream response exceeded size limit");
      res.status(413).json({
        error: "response_too_large",
        message: "The linked page is too large to preview.",
      });
      return;
    }
    req.log.error({ err }, "Error fetching metadata");
    res.status(500).json({ error: "fetch_failed", message: "Failed to fetch metadata. The URL may be private or blocked." });
  }
});

router.get("/fetch-metadata/history", async (req, res) => {
  const parsed = ListFetchHistoryQueryParams.safeParse(req.query);
  const limit = parsed.success ? (parsed.data.limit ?? 20) : 20;
  const offset = parsed.success ? (parsed.data.offset ?? 0) : 0;

  const items = await db
    .select()
    .from(fetchHistoryTable)
    .where(eq(fetchHistoryTable.workspaceId, req.workspace!.id))
    .orderBy(desc(fetchHistoryTable.fetchedAt))
    .limit(limit)
    .offset(offset);

  const total = items.length;

  res.json({
    items: items.map((item) => ({
      ...item,
      publishedAt: item.publishedAt?.toISOString(),
      fetchedAt: item.fetchedAt.toISOString(),
      tags: item.tags ? item.tags.split(",") : [],
    })),
    total,
    limit,
    offset,
  });
});

export default router;
