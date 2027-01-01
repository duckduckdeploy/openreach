import { DEFAULT_CONVERSATION_SOURCES, DEFAULT_MENTION_SOURCES, type Lead, PLATFORM_IDS, SOURCE_IDS, websiteDomain } from "@openreach/shared";
import type { YepApi } from "@openreach/yepapi";
import { z } from "zod";
import { analyseCreator, ANALYSE_USD, discoverCreators, discoveryCalls, similarInstagram } from "../lib/creators";
import { EMAIL_USD, emailMethod, findLeadEmails, MAPS_PAGE_USD, searchPlaces } from "../lib/leads";
import { affordableForAi, AI_MIN_USD, aiScore, applyVerdicts, planSearches, rankCommunities, runSearches, type SearchRequest, moreToRead } from "../lib/mention-search";
import { mapLimit } from "../lib/pool";
import { checkSubreddit, draftThreadReply, readRules, readThread, type ReplyFor, RULES_USD, SUBREDDIT_USD, THREAD_USD, threadOf, requireThread } from "../lib/threads";
import { askEngines, ENGINE_IDS, ENGINES } from "../lib/ai-answers";
import { plain } from "../lib/community";
import { AppError } from "../lib/errors";
import { cached, errorMessage, isFatalForRun } from "../lib/yep";

/**
 * The market a lookup runs in: a project's, or one chosen for a standalone tool (id null).
 * Omitted country and language fields in a lookup's input fall back to it.
 */
export type Market = { id: string | null; locationCode: number; country: string; language: string; description?: string | null } & ReplyFor;
type Project = Market;
export type Estimate = { min: number; max: number | null; formula?: string };
/** `partial`: some paid parts failed; the result is returned but not cached. */
type Result = { data: unknown; costUsd: number; partial?: boolean };

export type Lookup<S extends z.ZodObject = z.ZodObject> = {
  name: string;
  title: string;
  description: string;
  feature: string;
  /** Seconds a result is reused for the same user and input. 0 = never cached. */
  ttl: number;
  /** The result depends on the project's name and website, so another project gets its own. */
  aboutProject?: boolean;
  input: S;
  estimate: (input: z.infer<S>, project: Project) => Estimate;
  /** `maxCostUsd` is passed only to lookups without an upper price (estimate.max null), which must stay under it while running. */
  run: (yep: YepApi, input: z.infer<S>, project: Project, limits: { maxCostUsd?: number; userId?: string }) => Promise<Result>;
};

const HOUR = 3600;
const DAY = 24 * HOUR;

const round = (n: number) => Math.round(n * 100) / 100;
const flat = (usd: number, formula: string): Estimate => ({ min: round(usd), max: round(usd), formula });

function define<S extends z.ZodObject>(lookup: Lookup<S>): Lookup {
  return lookup as unknown as Lookup;
}

const platform = z.enum(PLATFORM_IDS as ["youtube", "tiktok", "instagram", "x"]);
const handle = z.string().trim().min(1).max(200).describe("Handle (with or without @), profile URL, or YouTube channel ID");
const country = z.string().trim().length(2).toLowerCase().optional().describe("ISO country code, e.g. us. Defaults to the project's country.");
const language = z.string().min(2).max(10).optional().describe("Language code, e.g. en. Defaults to the project's language.");
const terms = (max: number, what: string) => z.array(z.string().trim().min(2).max(120)).min(1).max(max).describe(what);
const sources = (fallback: string[]) =>
  z
    .array(z.enum(SOURCE_IDS as [string, ...string[]]))
    .min(1)
    .max(SOURCE_IDS.length)
    .default(fallback)
    .describe("Source IDs to search (see list_sources). Defaults to the usual communities.");
const depth = z.union([z.literal(10), z.literal(20)]).default(10).describe("How much to read per search: 10 ($0.03 through Google, $0.01 direct) or 20 (twice that)");
const days = z.number().int().min(1).max(3650).optional().describe("Only pages from the last N days");
const aiScoring = z.boolean().default(false).describe("Let an AI model check each result's relevance, intent and sentiment. About $0.01 per 25 results.");

/** DAY is in seconds (cache TTLs); dates are in milliseconds. */
const since = (d?: number) => (d ? new Date(Date.now() - d * DAY * 1000) : undefined);

/** Price of a community search: Google searches, plus the AI pass when asked (token-priced, so open-ended). */
function searchEstimate(request: SearchRequest, ai: boolean): Estimate {
  const plan = planSearches(request);
  const pages = Math.ceil((request.depth ?? 10) / 10);
  const formula = [
    plan.directSearches && `${plan.directSearches} direct searches × $0.01${pages > 1 ? ` a page, up to ${pages} pages` : ""}`,
    plan.serpSearches && `${plan.serpSearches} Google searches × $${(pages * 0.03).toFixed(2)}, more when Google drops site: and a search is tried again`,
    plan.apiSearches && `${plan.apiSearches} free API searches`,
    ai && "AI scoring from $0.01 per 25 results",
  ]
    .filter(Boolean)
    .join(" + ");
  return ai ? { min: round(plan.usd + AI_MIN_USD), max: null, formula } : { min: plan.usd, max: plan.usdMax, formula };
}

/** Runs a plan for a lookup. An error that stops every call (bad key, no credits) is thrown unless something was already found. */
async function searchCommunities(yep: YepApi, request: SearchRequest, limits: { maxCostUsd?: number; userId?: string }) {
  const outcome = await runSearches(yep, planSearches(request), request, { isFatal: isFatalForRun, ...limits });
  if (outcome.fatal && !outcome.mentions.length) throw outcome.fatal;
  const warnings = outcome.fatal ? [`Stopped early: ${errorMessage(outcome.fatal)}`, ...outcome.warnings] : outcome.warnings;
  return { ...outcome, warnings };
}

async function communitySearch(yep: YepApi, request: SearchRequest, ai: boolean, product: string | null | undefined, { maxCostUsd, userId }: { maxCostUsd?: number; userId?: string }) {
  // The AI pass keeps the room its first batch needs.
  const outcome = await searchCommunities(yep, request, { userId, maxCostUsd: maxCostUsd == null ? undefined : maxCostUsd - (ai ? AI_MIN_USD : 0) });
  let mentions = outcome.mentions;
  let costUsd = outcome.costUsd;
  const warnings = [...outcome.warnings];
  if (ai && mentions.length && !outcome.fatal) {
    // Token-priced: score only as many batches as the ceiling leaves room for, best results first.
    const scored = mentions.slice(0, affordableForAi(mentions.length, costUsd, maxCostUsd));
    if (scored.length < mentions.length) warnings.push(`AI scoring covered the first ${scored.length} results to stay under the spending limit.`);
    const scoring = await aiScore(yep, scored, { mode: request.mode, terms: request.terms, product });
    costUsd += scoring.costUsd;
    if (scoring.failed) warnings.push(`${scoring.failed} AI scoring batch${scoring.failed === 1 ? "" : "es"} failed; those results keep their keyword scores.${scoring.hint}`);
    mentions = [...applyVerdicts(scored, scoring.verdicts), ...mentions.slice(scored.length)];
    if (request.mode === "topic") mentions.sort((a, b) => b.intent - a.intent);
  }
  const partial = warnings.length > 0;
  if (outcome.more.length) warnings.push(moreToRead(outcome.more));
  return { mentions, costUsd: round(costUsd), warnings, searches: outcome.searchesDone, partial };
}

/** Top subreddits whose size is looked up. */
const SIZED = 8;
const threadUrl = z.string().trim().max(500).describe("Full link of a Reddit post or an X post");
const subreddit = z
  .string()
  .trim()
  .max(200)
  .transform((value) => value.replace(/^https?:\/\/(\w+\.)?reddit\.com\//i, "").replace(/^\/?r\//i, "").replace(/\/.*$/, ""))
  .pipe(z.string().regex(/^\w{2,21}$/, "That is not a subreddit name"))
  .describe("Subreddit name, e.g. smallbusiness or r/smallbusiness");
const reply = z.object({ author: z.string().max(100).nullable().default(null), text: z.string().max(2000), score: z.number().nullable().default(null), publishedAt: z.string().max(40).nullable().default(null), depth: z.number().int().min(0).default(0), url: z.string().max(500).nullable().default(null) });
const threadText = z.object({ locked: z.boolean().default(false),  title: z.string().max(600).nullable().default(null), text: z.string().max(9000).default(""), replies: z.array(reply).max(100).default([]) });

export const lookups: Lookup[] = [
  // ── Influencers ───────────────────────────────────────────────────────────
  define({
    name: "find_creators",
    title: "Find creators",
    description:
      "Creators on YouTube, TikTok, Instagram or X for a niche keyword, ranked by how often and how widely they appear for it. Returns followers where search shows them; run analyse_creator for averages, engagement and contacts.",
    feature: "influencers",
    ttl: DAY,
    input: z.object({
      platform,
      query: z.string().trim().min(2).max(120).describe("Niche or topic, e.g. home espresso"),
      pages: z.number().int().min(1).max(3).default(1).describe("Result pages per search; more pages find more creators"),
      country,
      language,
    }),
    estimate: (i) => flat(discoveryCalls(i.platform, i.pages) * 0.01, `${discoveryCalls(i.platform, i.pages)} searches × $0.01`),
    run: async (yep, i, p) => {
      const found = await discoverCreators(yep, i.platform, i.query, { pages: i.pages, country: i.country ?? p.country, language: i.language ?? p.language });
      return { data: { platform: i.platform, query: i.query, ...found }, costUsd: found.costUsd, partial: found.partial };
    },
  }),
  define({
    name: "analyse_creator",
    title: "Analyse a creator",
    description: "One creator's profile and recent posts: followers, average views, likes and comments, engagement rate, posts per week, last post, country, emails and phones in the bio, and links.",
    feature: "influencers",
    ttl: DAY,
    input: z.object({ platform, handle }),
    estimate: () => ({ ...ANALYSE_USD, formula: "Profile and recent posts, $0.01 each (a YouTube handle is looked up first, $0.01)" }),
    run: async (yep, i) => {
      const { creator, costUsd } = await analyseCreator(yep, i.platform, i.handle);
      return { data: creator, costUsd };
    },
  }),
  define({
    name: "analyse_creators",
    title: "Analyse several creators",
    description: "analyse_creator for up to 25 creators on one platform at once. Creators that fail are listed in `failed`.",
    feature: "influencers",
    ttl: DAY,
    input: z.object({ platform, handles: z.array(handle).min(1).max(25) }),
    estimate: (i) => ({ min: round(i.handles.length * ANALYSE_USD.min), max: round(i.handles.length * ANALYSE_USD.max), formula: `${i.handles.length} creators × $0.02–0.03` }),
    run: async (yep, i) => {
      let costUsd = 0;
      const failed: { handle: string; error: string }[] = [];
      const creators = await mapLimit(i.handles, 4, async (h) => {
        try {
          const res = await analyseCreator(yep, i.platform, h);
          costUsd += res.costUsd;
          return res.creator;
        } catch (error) {
          failed.push({ handle: h, error: (error as Error).message });
          return null;
        }
      });
      return { data: { creators: creators.filter(Boolean), failed }, costUsd: round(costUsd), partial: failed.length > 0 };
    },
  }),
  define({
    name: "similar_creators",
    title: "Similar Instagram accounts",
    description: "Instagram's own suggestions of accounts like one you already know: a quick way to grow a shortlist of lookalike creators.",
    feature: "influencers",
    ttl: 7 * DAY,
    input: z.object({ handle }),
    estimate: () => flat(0.01, "$0.01 per call"),
    run: async (yep, i) => {
      const res = await similarInstagram(yep, i.handle);
      return { data: { handle: i.handle, creators: res.creators }, costUsd: res.costUsd };
    },
  }),

  // ── Leads ────────────────────────────────────────────────────────────────
  define({
    name: "find_leads",
    title: "Find leads on Google Maps",
    description:
      "Businesses on Google Maps for a search in a place (\"plumber\" in \"Austin, TX\"): name, category, address, phone, website, rating, reviews, status and hours. Up to 3 pages of 20. Filter the result with the rules in the app, or pass minRating/openNow/includedType here. For a whole city, use a project lead search with grid mode.",
    feature: "leads",
    ttl: 7 * DAY,
    input: z.object({
      query: z.string().trim().min(2).max(120).describe("What to find, e.g. plumber, vegan restaurant, dentist"),
      location: z.string().trim().max(120).optional().describe("Where: a city, region, postcode or neighbourhood"),
      pages: z.number().int().min(1).max(3).default(1).describe("Pages of 20 places, $0.07 each"),
      includedType: z.string().trim().max(60).optional().describe("A Google place type, e.g. restaurant, plumber, dentist"),
      minRating: z.number().min(0).max(5).optional(),
      openNow: z.boolean().optional(),
      priceLevels: z.array(z.enum(["free", "inexpensive", "moderate", "expensive", "very_expensive"])).optional(),
      latitude: z.number().min(-90).max(90).optional().describe("Search around this point instead of (or with) a location name"),
      longitude: z.number().min(-180).max(180).optional(),
      radiusKm: z.number().min(0.1).max(50).optional(),
      country,
      language,
    }),
    estimate: (i) => ({ min: MAPS_PAGE_USD, max: round(i.pages * MAPS_PAGE_USD), formula: `Up to ${i.pages} pages × $0.07 (fewer when Google has no more)` }),
    run: async (yep, i, p) => {
      const bias = i.latitude != null && i.longitude != null ? { latitude: i.latitude, longitude: i.longitude, radius_m: Math.round((i.radiusKm ?? 5) * 1000) } : undefined;
      const res = await searchPlaces(yep, {
        query: i.query,
        location: i.location,
        pages: i.pages,
        bias,
        params: { includedType: i.includedType, minRating: i.minRating, openNow: i.openNow, priceLevels: i.priceLevels, region: i.country ?? p.country, language: i.language ?? p.language },
      });
      return { data: { query: i.query, location: i.location ?? null, pages: res.pages, leads: res.leads, warnings: res.error ? [`Only the first ${res.pages === 1 ? "page" : `${res.pages} pages`} loaded: ${errorMessage(res.error)}`] : [] }, costUsd: res.costUsd, partial: Boolean(res.error) };
    },
  }),
  define({
    name: "lead_emails",
    title: "Find emails for leads",
    description:
      "Contact emails for up to 25 businesses that have their own website, read from the homepage ($0.01 each). Leads without a website are skipped for free.",
    feature: "leads",
    ttl: 30 * DAY,
    input: z.object({
      leads: z.array(z.object({ placeId: z.string().min(1).max(300), name: z.string().max(300).default(""), website: z.string().max(2000).nullable().optional(), domain: z.string().max(253).nullable().optional() })).min(1).max(25),
      method: emailMethod,
    }),
    estimate: (i) => {
      const withSite = i.leads.filter((l) => l.domain || l.website).length;
      return { min: 0, max: round(withSite * EMAIL_USD), formula: `${withSite} leads with a website × $${EMAIL_USD.toFixed(2)}` };
    },
    run: async (yep, i) => {
      let costUsd = 0;
      const failed: string[] = [];
      const results = await mapLimit(i.leads, 4, async (l) => {
        const lead = { placeId: l.placeId, name: l.name, website: l.website ?? null, domain: l.domain ?? websiteDomain(l.website) } as Lead;
        try {
          const res = await findLeadEmails(yep, lead);
          costUsd += res.costUsd;
          return { placeId: l.placeId, emails: res.emails };
        } catch (error) {
          failed.push(`${l.name || l.placeId}: ${(error as Error).message}`);
          return { placeId: l.placeId, emails: [] as string[] };
        }
      });
      return { data: { method: i.method, results, failed }, costUsd: round(costUsd), partial: failed.length > 0 };
    },
  }),

  // ── Communities ──────────────────────────────────────────────────────────
  define({
    name: "brand_mentions",
    title: "Brand mentions",
    description:
      "Pages in communities that name your brand: Reddit, Quora, Hacker News, GitHub, Stack Overflow, X, LinkedIn, Product Hunt, review sites and more. Reddit, X, YouTube, TikTok and Google News are searched directly ($0.01 a search), Hacker News, GitHub and Stack Overflow through free APIs, and the rest through Google ($0.03 a search, tried again in another form when Google drops site:). Results must contain one of the terms. Defaults to the last 30 days.",
    feature: "mentions",
    ttl: 6 * HOUR,
    input: z.object({
      terms: terms(5, "Brand names and spellings, e.g. PostHog, posthog.com"),
      excludes: z.array(z.string().trim().min(2).max(60)).max(10).default([]).describe("Drop results containing these words"),
      sources: sources(DEFAULT_MENTION_SOURCES),
      depth,
      days: days.default(30),
      aiScoring,
    }),
    estimate: (i) => searchEstimate({ mode: "brand", terms: i.terms, excludes: i.excludes, sources: i.sources, depth: i.depth, since: since(i.days) }, i.aiScoring),
    run: async (yep, i, p, limits) => {
      const request: SearchRequest = { mode: "brand", terms: i.terms, excludes: i.excludes, sources: i.sources, depth: i.depth, since: since(i.days), market: p };
      const res = await communitySearch(yep, request, i.aiScoring, p.description, limits);
      return { data: { terms: i.terms, mentions: res.mentions, communities: rankCommunities(res.mentions).slice(0, 20), warnings: res.warnings, searches: res.searches }, costUsd: res.costUsd, partial: res.partial };
    },
  }),
  define({
    name: "find_conversations",
    title: "Find customers in communities",
    description:
      "People asking about a problem your product solves: threads and questions phrased as requests (\"best…\", \"looking for…\", \"alternative to…\"), ranked by buying intent 0–100, with the communities they cluster in. Name competitors to catch people unhappy with them.",
    feature: "conversations",
    ttl: 12 * HOUR,
    input: z.object({
      problems: terms(3, "Problems or categories, e.g. crm for small business, track freelance invoices"),
      competitors: z.array(z.string().trim().min(2).max(60)).max(5).default([]),
      excludes: z.array(z.string().trim().min(2).max(60)).max(10).default([]),
      sources: sources(DEFAULT_CONVERSATION_SOURCES),
      phrasings: z.number().int().min(1).max(6).default(3).describe("Request phrasings per problem for Google sources"),
      depth,
      days: days.default(365),
      aiScoring,
    }),
    estimate: (i) =>
      searchEstimate({ mode: "topic", terms: i.problems, competitors: i.competitors, excludes: i.excludes, sources: i.sources, depth: i.depth, phrasings: i.phrasings, since: since(i.days) }, i.aiScoring),
    run: async (yep, i, p, limits) => {
      const request: SearchRequest = { mode: "topic", terms: i.problems, competitors: i.competitors, excludes: i.excludes, sources: i.sources, depth: i.depth, phrasings: i.phrasings, since: since(i.days), market: p };
      const res = await communitySearch(yep, request, i.aiScoring, p.description, limits);
      return { data: { problems: i.problems, mentions: res.mentions, communities: rankCommunities(res.mentions).slice(0, 25), warnings: res.warnings, searches: res.searches }, costUsd: res.costUsd, partial: res.partial };
    },
  }),
  define({
    name: "find_subreddits",
    title: "Subreddit finder",
    description:
      "The subreddits where a topic is discussed most: ranked by matching threads, replies on them and how recent they are, with example threads and the size of the top ones, plus subreddits named for the topic. Use check_subreddit before posting in one. The best places to be active for an audience.",
    feature: "conversations",
    ttl: 7 * DAY,
    input: z.object({
      topics: terms(5, "Topics, problems or product categories"),
      phrasings: z.number().int().min(1).max(6).default(3),
      depth: z.union([z.literal(10), z.literal(20), z.literal(30)]).default(20).describe("10 reads one page of results per search, 20 two, 30 three; more pages find more communities"),
      days: days.default(730),
    }),
    estimate: (i) => {
      const search = searchEstimate({ mode: "topic", terms: i.topics, sources: ["reddit"], phrasings: i.phrasings, depth: i.depth, since: since(i.days) }, false);
      const named = i.topics.length * 0.01;
      return { min: round(search.min + named), max: round((search.max ?? search.min) + named + SIZED * 0.01), formula: `${search.formula} + ${i.topics.length} subreddit searches × $0.01 + up to ${SIZED} subreddit profiles × $0.01` };
    },
    run: async (yep, i, _p, limits) => {
      const request: SearchRequest = { mode: "topic", terms: i.topics, sources: ["reddit"], phrasings: i.phrasings, depth: i.depth, since: since(i.days) };
      const outcome = await searchCommunities(yep, request, { userId: limits.userId });
      const subreddits = rankCommunities(outcome.mentions.filter((m) => m.community?.startsWith("r/")));
      const warnings = [...outcome.warnings];
      let costUsd = outcome.costUsd;
      // The extras: a failure here leaves the ranking itself whole, so it is not worth failing for.
      const extra = async <T>(call: Promise<{ data: T; costUsd: number }>): Promise<T | null> => {
        try {
          const res = await call;
          costUsd += res.costUsd;
          return res.data;
        } catch (error) {
          if (!warnings.some((warning) => warning.startsWith("Some subreddit details"))) warnings.push(`Some subreddit details are missing: ${errorMessage(error)}`);
          return null;
        }
      };
      const details = new Map<string, { members: number | null; about: string | null }>();
      await mapLimit(subreddits.slice(0, SIZED), 4, async ({ community }) => {
        const info = await extra(yep.reddit.subreddit({ subreddit: community.slice(2) }));
        if (info) details.set(community, { members: info.subscribers ?? null, about: plain(info.description, 300) || null });
      });
      const known = new Set(subreddits.map((s) => s.community.toLowerCase()));
      const named: { community: string; about: string | null }[] = [];
      await mapLimit(i.topics, 4, async (topic) => {
        for (const s of (await extra(yep.reddit.searchSubreddits({ query: topic })))?.subreddits ?? []) {
          const community = `r/${s.name}`;
          if (!s.name || s.over_18 || known.has(community.toLowerCase())) continue;
          known.add(community.toLowerCase());
          named.push({ community, about: plain(s.description, 300) || null });
        }
      });
      return {
        data: { topics: i.topics, subreddits: subreddits.map((s) => ({ ...s, members: null, about: null, ...details.get(s.community) })), named: named.slice(0, 20), threads: outcome.mentions.slice(0, 100), warnings },
        costUsd: round(costUsd),
        partial: warnings.length > 0,
      };
    },
  }),
  define({
    name: "check_subreddit",
    title: "Check a subreddit",
    description: "Whether a subreddit is worth posting in, and what it allows: members, posts a day, usual replies, who may post, and its rules, with those about promotion marked. Read this before answering or posting there.",
    feature: "conversations",
    ttl: 7 * DAY,
    input: z.object({ subreddit }),
    estimate: () => ({ ...SUBREDDIT_USD, formula: "Profile, rules and latest posts, $0.01 each" }),
    run: async (yep, i) => {
      const { costUsd, ...data } = await checkSubreddit(yep, i.subreddit);
      return { data, costUsd: round(costUsd), partial: data.warnings.length > 0 };
    },
  }),
  define({
    name: "read_thread",
    title: "Read a thread",
    description: "One Reddit or X post in full with up to 100 of its replies, best first. Read it before judging or answering a mention: search results show only the start.",
    feature: "conversations",
    ttl: HOUR / 2,
    input: z.object({ url: threadUrl }),
    estimate: (i) => {
      requireThread(i.url);
      return flat(THREAD_USD, "The post and its replies, $0.01 each");
    },
    run: async (yep, i) => {
      const { thread, costUsd, warnings } = await readThread(yep, requireThread(i.url));
      return { data: { ...thread, warnings }, costUsd: round(costUsd), partial: warnings.length > 0 };
    },
  }),
  define({
    name: "draft_reply",
    title: "Draft a reply to a thread",
    description:
      "An AI draft of a helpful reply to a Reddit or X thread, for the user to edit and post themselves; OpenReach never posts. It answers the question first, says so when it mentions the user's product, and leaves the product out where the subreddit's rules forbid promotion. Pass thread as read_thread returned it to avoid paying to read it again.",
    feature: "conversations",
    ttl: 0,
    input: z.object({
      url: threadUrl,
      thread: threadText.optional().describe("title, text and replies as read_thread returned them"),
      instructions: z.string().trim().max(1000).optional().describe("Anything to add or stress in this reply"),
    }),
    estimate: (i) => {
      const reading = (i.thread ? 0 : THREAD_USD) + (requireThread(i.url).platform === "reddit" ? RULES_USD : 0);
      return { min: round(reading + AI_MIN_USD), max: null, formula: `${i.thread ? "" : "Reading the thread $0.02 + "}${threadOf(i.url)?.platform === "reddit" ? "subreddit rules $0.01 + " : ""}AI from $0.01` };
    },
    run: async (yep, i, p, { userId }) => {
      const ref = requireThread(i.url);
      let costUsd = 0;
      // Kept for half an hour, so trying again after the AI failed does not pay for the same reading twice.
      const reading = async <T>(what: string, run: () => Promise<{ data: T; costUsd: number; partial?: boolean }>) => {
        const res = userId ? await cached(userId, `draft_reply:${what}`, { url: i.url, project: p.id }, HOUR / 2, false, run) : { ...(await run()), cached: false };
        if (!res.cached) costUsd += res.costUsd;
        return res.data;
      };
      const given = i.thread && { platform: ref.platform, url: i.url, community: ref.platform === "reddit" ? `r/${ref.subreddit}` : null, author: null, publishedAt: null, score: null, comments: null, ...i.thread };
      const read = given ? null : await reading("thread", async () => { const { costUsd: paid, ...data } = await readThread(yep, ref); return { data, costUsd: paid, partial: data.warnings.length > 0 }; });
      const warnings = [...(read?.warnings ?? [])];
      const thread = given ?? read!.thread;
      let rules: Awaited<ReturnType<typeof readRules>>["rules"] = [];
      if (ref.platform === "reddit") {
        try {
          rules = await reading("rules", async () => { const res = await readRules(yep, ref.subreddit); return { data: res.rules, costUsd: res.costUsd }; });
        } catch (error) {
          if (isFatalForRun(error)) throw error;
          warnings.push("The subreddit's rules could not be read. Check them before you post.");
        }
      }
      const draft = await draftThreadReply(yep, thread, rules, p, i.instructions);
      return { data: { url: i.url, reply: draft.reply, promotionRules: rules.filter((rule) => rule.aboutPromotion), locked: thread.locked, warnings }, costUsd: round(costUsd + draft.costUsd) };
    },
  }),
  define({
    name: "ai_answers",
    title: "What AI assistants answer",
    description:
      "Asks ChatGPT, Gemini and Google's AI Mode what a buyer would ask, and reports whether each answer names the user's brand or its competitors, in which order, and which pages it cites. Ask without naming the brand (\"best invoicing app for plumbers\"), or every answer will name it. Answers vary from one time to the next, so read the result as a sample. The cited pages are where being listed or mentioned would help.",
    feature: "ai-answers",
    aboutProject: true,
    ttl: DAY,
    input: z.object({
      questions: z.array(z.string().trim().min(3).max(300)).min(1).max(3).describe("What a buyer would ask, without the brand's name"),
      engines: z.array(z.enum(ENGINE_IDS)).min(1).max(ENGINE_IDS.length).default([...ENGINE_IDS]).transform((ids) => [...new Set(ids)]),
      brand: z.array(z.string().trim().min(2).max(80)).max(5).default([]).describe("Names the brand goes by. Default: the project's name"),
      competitors: z.array(z.string().trim().min(2).max(80)).max(8).default([]),
    }),
    estimate: (i) => {
      const price = i.engines.reduce((sum, engine) => sum + ENGINES[engine].usd, 0);
      return flat(round(i.questions.length * price), `${i.questions.length} question${i.questions.length === 1 ? "" : "s"} × (${i.engines.map((engine) => `${ENGINES[engine].name} $${ENGINES[engine].usd.toFixed(2)}`).join(" + ")})`);
    },
    run: async (yep, i, p) => {
      const names = i.brand.length ? i.brand : p.name ? [p.name] : [];
      if (!names.length) throw new AppError(400, "bad_request", "Say what your brand is called, in brand.");
      const own = new Set(names.map((name) => name.toLowerCase()));
      const { costUsd, incomplete, ...data } = await askEngines(yep, [...new Set(i.questions)], i.engines, { names, domain: p.domain ? p.domain.replace(/^www\./, "").toLowerCase() : null }, [...new Set(i.competitors)].filter((name) => !own.has(name.toLowerCase())), p);
      return { data, costUsd: round(costUsd), partial: incomplete };
    },
  }),
];

export const lookupByName = new Map(lookups.map((lookup) => [lookup.name, lookup]));
