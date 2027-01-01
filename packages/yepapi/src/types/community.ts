/**
 * Reddit, X and news, as HybridAPI documents them (2026-12-31, not yet checked against live answers).
 * Only the fields OpenReach reads are typed, and all of them are optional.
 */

export interface RedditPost {
  id?: string;
  title?: string;
  author?: string | null;
  /** Without `r/`. */
  subreddit?: string;
  permalink?: string;
  selftext?: string | null;
  is_deleted?: boolean;
  score?: number | null;
  num_comments?: number | null;
  created_utc?: number | null;
  created_at?: string | null;
  over_18?: boolean;
  stickied?: boolean;
  locked?: boolean;
}
export interface RedditPostsData {
  posts?: RedditPost[];
  cursor?: string | null;
}
export interface RedditSearchParams {
  query: string;
  subreddit?: string;
  /** Default `relevance`. */
  sort?: 'relevance' | 'hot' | 'top' | 'new' | 'comments';
  /** Only used with `sort: "top"`. */
  time?: 'hour' | 'day' | 'week' | 'month' | 'year' | 'all';
  cursor?: string;
}
export interface SubredditParams {
  /** `python`, `r/python` or a URL. */
  subreddit: string;
}
export interface SubredditPostsParams extends SubredditParams {
  sort?: 'hot' | 'new' | 'top' | 'controversial';
  time?: RedditSearchParams['time'];
  cursor?: string;
}
export interface Subreddit {
  name?: string;
  title?: string | null;
  description?: string | null;
  subscribers?: number | null;
  created_at?: string | null;
  over_18?: boolean;
  quarantine?: boolean;
  /** `public`, `restricted`, `private`… */
  type?: string | null;
  /** `any`, `link` or `self`. */
  submission_type?: string | null;
  url?: string;
}
export interface SubredditSearchParams {
  query: string;
  cursor?: string;
}
export interface SubredditSearchData {
  subreddits?: Subreddit[];
  cursor?: string | null;
}
export interface SubredditRulesData {
  rules?: { title?: string; description?: string | null; applies_to?: string }[];
}
export interface RedditUrlParams {
  /** A full post URL; redd.it links do not work. */
  url: string;
}
export interface RedditCommentsParams extends RedditUrlParams {
  sort?: 'top' | 'new' | 'controversial' | 'old' | 'qa';
  cursor?: string;
}
export interface RedditComment {
  author?: string | null;
  body?: string | null;
  created_at?: string | null;
  depth?: number;
  is_deleted?: boolean;
  permalink?: string;
  score?: number | null;
  replies?: RedditComment[];
}
export interface RedditCommentsData {
  comments?: RedditComment[];
  cursor?: string | null;
}

export interface XUser {
  id?: string;
  username?: string;
  name?: string | null;
  description?: string | null;
  location?: string | null;
  website?: string | null;
  avatar?: string | null;
  followers_count?: number | null;
  tweet_count?: number | null;
  is_blue_verified?: boolean;
  verified?: boolean;
  protected?: boolean;
}
export interface Tweet {
  id?: string;
  url?: string;
  text?: string;
  created_at?: string | null;
  author?: XUser | null;
  likes?: number | null;
  retweets?: number | null;
  replies?: number | null;
  quotes?: number | null;
  views?: number | null;
  is_retweet?: boolean;
  in_reply_to_tweet_id?: string | null;
  possibly_sensitive?: boolean;
}
export interface XSearchParams {
  /** Any X search operators. */
  query: string;
  /** Default `top`. */
  type?: 'top' | 'latest' | 'people' | 'media';
  count?: number;
  cursor?: string;
}
export interface XSearchData {
  tweets?: Tweet[];
  /** With `type: "people"`. */
  users?: XUser[];
  cursor?: string | null;
}
export interface XUserParams {
  username: string;
}
export interface XUserTweetsParams extends XUserParams {
  count?: number;
  cursor?: string;
}
export interface TweetParams {
  /** An ID or a post URL. */
  tweet: string;
}
export interface TweetRepliesParams extends TweetParams {
  sort?: 'relevance' | 'recency' | 'likes';
  count?: number;
  cursor?: string;
}
export interface TweetsData {
  tweets?: Tweet[];
  cursor?: string | null;
}

export interface GoogleNewsParams {
  query: string;
  /** Default 10, at most 100. */
  depth?: number;
  location_code?: number;
  language?: string;
}
export interface GoogleNewsData {
  results?: { type?: string; title?: string; url?: string; description?: string; domain?: string; data?: { timestamp?: string } }[];
}
