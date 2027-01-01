import { parseCount, relativeToDate, type SourceDirect } from "@openreach/shared";
import type { RedditPost, Tweet, YepApi } from "@openreach/yepapi";
import { type CommunityHit, plain } from "./community";
import { clipWords } from "./text";

/**
 * Reddit, X, YouTube, TikTok and Google News searched on the platform itself, through HybridAPI, in
 * the shape the free community APIs answer in. Every page is one $0.01 call.
 */

export const DIRECT_PAGE_USD = 0.01;

export type DirectOptions = {
  mode: "brand" | "topic";
  since?: Date;
  excludes?: string[];
  market?: { locationCode: number; language: string };
  cursor?: string;
};
type Page = { hits: CommunityHit[]; costUsd: number; next?: string };

const MONTH = 31 * 86_400_000;

/** A date as ISO text, or null for anything that is not one: these come from outside. */
export const isoDate = (value: string | number | null | undefined): string | null => {
  const time = typeof value === "number" ? value * 1000 : value ? Date.parse(value) : Number.NaN;
  return Number.isFinite(time) && Math.abs(time) < 8.64e15 ? new Date(time).toISOString() : null;
};

/** Newest first for a brand, and for a monitor's short look back; the best matches over a longer time. */
const wantsNewest = ({ mode, since }: DirectOptions) => mode === "brand" || (since != null && Date.now() - since.getTime() <= 3 * MONTH);

/** A brand of several words is looked for as one name. */
const phrase = (query: string, mode: DirectOptions["mode"]) => (mode === "brand" && /\s/.test(query) ? `"${query.replaceAll('"', "")}"` : query);

export const redditUrl = (post: Pick<RedditPost, "permalink">) => (post.permalink?.startsWith("/") ? `https://www.reddit.com${post.permalink}` : (post.permalink ?? ""));

const redditHit = (post: RedditPost): CommunityHit | null =>
  post.over_18 || post.is_deleted || !post.permalink || !post.title
    ? null
    : {
        url: redditUrl(post),
        title: plain(post.title, 300),
        snippet: plain(post.selftext),
        author: post.author ?? null,
        publishedAt: isoDate(post.created_at) ?? isoDate(post.created_utc),
        comments: post.num_comments ?? null,
        score: post.score ?? null,
        community: post.subreddit ? `r/${post.subreddit}` : null,
      };

export const tweetUrl = (tweet: Tweet) => tweet.url ?? (tweet.id ? `https://x.com/${tweet.author?.username ?? "i"}/status/${tweet.id}` : "");

/** A post has no title, so it starts with its own words. */
function tweetHit(tweet: Tweet): CommunityHit | null {
  const text = plain(tweet.text, 1000);
  const url = tweetUrl(tweet);
  if (!text || !url || tweet.is_retweet || tweet.possibly_sensitive) return null;
  const title = clipWords(text, 140);
  return {
    url,
    title,
    snippet: title === text ? "" : text,
    author: tweet.author?.username ? `@${tweet.author.username}` : null,
    publishedAt: isoDate(tweet.created_at),
    comments: tweet.replies ?? null,
    score: tweet.likes ?? null,
    community: "X (Twitter)",
  };
}

const kept = (hits: (CommunityHit | null)[], since?: Date) =>
  // Undated results stay: the search was asked for recent ones.
  hits.filter((hit): hit is CommunityHit => hit !== null && (!since || !hit.publishedAt || Date.parse(hit.publishedAt) >= since.getTime()));

/** Nothing older is wanted once a page sorted by date reaches past the start. */
const reachedStart = (dates: (string | null)[], since?: Date) => since != null && dates.some((date) => date != null && Date.parse(date) < since.getTime());

async function searchReddit(yep: YepApi, query: string, options: DirectOptions): Promise<Page> {
  const newest = wantsNewest(options);
  const res = await yep.reddit.search({ query: phrase(query, options.mode), sort: newest ? "new" : "relevance", cursor: options.cursor });
  const posts = res.data.posts ?? [];
  const done = newest && reachedStart(posts.map((post) => isoDate(post.created_at)), options.since);
  return { hits: kept(posts.map(redditHit), options.since), costUsd: res.costUsd, next: done || !posts.length ? undefined : (res.data.cursor ?? undefined) };
}

async function searchX(yep: YepApi, query: string, options: DirectOptions): Promise<Page> {
  const excludes = (options.excludes ?? []).map((word) => word.trim()).filter((word) => word && !/\s/.test(word));
  const since = options.since ? `since:${options.since.toISOString().slice(0, 10)}` : "";
  // X takes 512 characters. Words that do not fit are dropped from the results afterwards, like all of them.
  let q = [phrase(query, options.mode), since].filter(Boolean).join(" ");
  for (const word of excludes) if (q.length + word.length + 2 <= 500) q += ` -${word}`;
  const res = await yep.x.search({ query: q, type: wantsNewest(options) ? "latest" : "top", count: 20, cursor: options.cursor });
  const tweets = res.data.tweets ?? [];
  return { hits: kept(tweets.map(tweetHit), options.since), costUsd: res.costUsd, next: tweets.length ? (res.data.cursor ?? undefined) : undefined };
}

async function searchYoutube(yep: YepApi, query: string, options: DirectOptions): Promise<Page> {
  const res = await yep.youtube.search({ query: phrase(query, options.mode), type: "video", sort: wantsNewest(options) ? "upload_date" : undefined, token: options.cursor });
  const videos = (res.data.data ?? []).filter((item) => item.type === "video" && item.videoId);
  const hits = videos.map((video) => ({
    url: `https://youtube.com/watch?v=${video.videoId}`,
    title: plain(video.title, 300),
    snippet: plain(video.description),
    author: video.channelTitle ?? null,
    publishedAt: isoDate(video.publishedAt) ?? isoDate(video.publishDate) ?? relativeToDate(video.publishedTimeText),
    comments: null,
    score: parseCount(video.viewCount),
    community: "YouTube",
  }));
  return { hits: kept(hits, options.since), costUsd: res.costUsd, next: videos.length ? res.data.continuation || undefined : undefined };
}

async function searchTiktok(yep: YepApi, query: string, options: DirectOptions): Promise<Page> {
  const res = await yep.tiktok.search({ keywords: query, count: "20", cursor: options.cursor });
  const videos = res.data.data?.videos ?? [];
  const hits = videos.map((video) => {
    const id = video.video_id ?? video.aweme_id;
    const handle = video.author?.unique_id;
    if (!id || !handle) return null;
    const text = plain(video.title ?? video.description, 1000);
    const title = clipWords(text, 140) || `Video by @${handle}`;
    return {
      url: `https://tiktok.com/@${handle}/video/${id}`,
      title,
      snippet: title === text ? "" : text,
      author: `@${handle}`,
      publishedAt: isoDate(video.create_time),
      comments: video.comment_count ?? video.statistics?.comment_count ?? null,
      score: video.digg_count ?? video.statistics?.digg_count ?? null,
      community: "TikTok",
    };
  });
  const next = res.data.data?.cursor;
  return { hits: kept(hits, options.since), costUsd: res.costUsd, next: res.data.data?.hasMore && next != null ? String(next) : undefined };
}

async function searchNews(yep: YepApi, query: string, options: DirectOptions): Promise<Page> {
  // Google News pages have no cursor: a deeper search repeats the first page, so there is only one.
  const after = options.since ? ` after:${options.since.toISOString().slice(0, 10)}` : "";
  const res = await yep.serp.googleNews({ query: `${phrase(query, options.mode)}${after}`, depth: 10, location_code: options.market?.locationCode, language: options.market?.language });
  const hits = (res.data.results ?? []).map((item) =>
    item.url && item.title && /^https?:\/\//i.test(item.url)
      ? { url: item.url, title: plain(item.title, 300), snippet: plain(item.description), author: null, publishedAt: isoDate(item.data?.timestamp), comments: null, score: null, community: item.domain?.replace(/^www\./, "") ?? "News" }
      : null,
  );
  return { hits: kept(hits, options.since), costUsd: res.costUsd };
}

const SEARCHES: Record<SourceDirect, (yep: YepApi, query: string, options: DirectOptions) => Promise<Page>> = {
  reddit: searchReddit,
  x: searchX,
  youtube: searchYoutube,
  tiktok: searchTiktok,
  news: searchNews,
};

export const searchDirect = (yep: YepApi, platform: SourceDirect, query: string, options: DirectOptions): Promise<Page> => SEARCHES[platform](yep, query, options);
