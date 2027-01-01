/**
 * The project database: everything a project finds and keeps, apart from accounts and billing
 * (core-schema.ts). Users live in the core database, so the columns that point at them (userId)
 * carry no foreign key and their rows here are removed in code: anything that deletes a user must
 * delete the user's projects and cache rows here too.
 */
import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  customType,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import type { CheckPart, ConnectionEvent, ConnectionKind, ContactChannel, Creator, Draft, DraftChannel, FeedList, FirstSearches, Lead, LeadCheck, MemberRole, MentionStatus, Outreach, PipelineStatus, ReportData, ReviewWatchKind, RuleGroup, Schedule, Sentiment } from "@openreach/shared";

import { createdAt, updatedAt } from "./columns";

const bytea = customType<{ data: Buffer }>({ dataType: () => "bytea" });

export type RunStatus = "queued" | "running" | "completed" | "failed" | "cancelled";

export const apiCache = pgTable(
  "api_cache",
  {
    userId: text("user_id").notNull(),
    key: text("key").notNull(),
    payload: jsonb("payload").notNull(),
    costUsd: doublePrecision("cost_usd").notNull().default(0),
    createdAt: createdAt(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.key] }), index("api_cache_expiry_idx").on(t.expiresAt)],
);

// ── Projects ────────────────────────────────────────────────────────────────

/** A product being marketed. Its description, keywords and competitors feed the searches. */
export const projects = pgTable(
  "projects",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id").notNull(),
    name: text("name").notNull(),
    domain: text("domain"),
    description: text("description"),
    // Niche and problem words: "home espresso", "crm for small business".
    keywords: text("keywords").array().notNull().default(sql`'{}'::text[]`),
    competitors: text("competitors").array().notNull().default(sql`'{}'::text[]`),
    locationCode: integer("location_code").notNull().default(2840),
    locationName: text("location_name").notNull().default("United States"),
    // ISO 3166-1 alpha-2, lowercase.
    country: text("country").notNull().default("us"),
    language: text("language").notNull().default("en"),
    // Free-form notes shared with agents over MCP (goal, audience, offer).
    context: jsonb("context").$type<Record<string, unknown>>().notNull().default({}),
    // Who message drafts come from, what they offer and how they sound.
    outreach: jsonb("outreach").$type<Outreach>().notNull().default({}),
    // Optional monthly ceiling on what the app spends for this project, in USD. The account's own limit applies too.
    monthlyLimitUsd: doublePrecision("monthly_limit_usd"),
    // Where to start, suggested from the website. Null once hidden, or never asked for.
    firstSearches: jsonb("first_searches").$type<FirstSearches>(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("projects_user_idx").on(t.userId)],
);

// ── Creators ────────────────────────────────────────────────────────────────

/** A creator saved to a project, with where outreach stands. `data` is the full Creator as last analysed. */
export const creators = pgTable(
  "creators",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    platform: text("platform").$type<Creator["platform"]>().notNull(),
    platformId: text("platform_id").notNull(),
    handle: text("handle").notNull(),
    name: text("name"),
    url: text("url").notNull(),
    followers: integer("followers"),
    avgViews: doublePrecision("avg_views"),
    engagementRate: doublePrecision("engagement_rate"),
    emails: text("emails").array().notNull().default(sql`'{}'::text[]`),
    country: text("country"),
    data: jsonb("data").$type<Creator>().notNull(),
    status: text("status").$type<PipelineStatus>().notNull().default("new"),
    notes: text("notes").notNull().default(""),
    tags: text("tags").array().notNull().default(sql`'{}'::text[]`),
    analysedAt: timestamp("analysed_at", { withTimezone: true }),
    nextContactOn: date("next_contact_on"),
    lastContactedOn: date("last_contacted_on"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("creators_unique").on(t.projectId, t.platform, t.platformId), index("creators_due_idx").on(t.projectId, t.nextContactOn)],
);

// ── Leads ───────────────────────────────────────────────────────────────────

/** A business saved to a project's lead list. One row per Google Place per project. */
export const leads = pgTable(
  "leads",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    placeId: text("place_id").notNull(),
    name: text("name").notNull(),
    category: text("category"),
    phone: text("phone"),
    website: text("website"),
    domain: text("domain"),
    rating: doublePrecision("rating"),
    reviews: integer("reviews"),
    address: text("address"),
    emails: text("emails").array().notNull().default(sql`'{}'::text[]`),
    data: jsonb("data").$type<Lead>().notNull(),
    status: text("status").$type<PipelineStatus>().notNull().default("new"),
    notes: text("notes").notNull().default(""),
    tags: text("tags").array().notNull().default(sql`'{}'::text[]`),
    // The lead search that first found it, if any.
    searchId: uuid("search_id"),
    // What paid checks found, each part with its own date. The reasons shown are worked out from this
    // and `data` whenever a lead is read; `score` is only their stored total, to sort by.
    checks: jsonb("checks").$type<LeadCheck>().notNull().default({}),
    score: integer("score").notNull().default(0),
    drafts: jsonb("drafts").$type<Partial<Record<DraftChannel, Draft>>>().notNull().default({}),
    nextContactOn: date("next_contact_on"),
    lastContactedOn: date("last_contacted_on"),
    // The company it became in the user's HubSpot, through which connection, and when it was last sent. Sent without an
    // ID: HubSpot never confirmed it, so the next export looks for it there first.
    hubspotId: text("hubspot_id"),
    hubspotFor: uuid("hubspot_for"),
    hubspotSentAt: timestamp("hubspot_sent_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("leads_unique").on(t.projectId, t.placeId), index("leads_due_idx").on(t.projectId, t.nextContactOn)],
);

/** A lead's homepage as a phone shows it. In its own table so lists never load it. */
export const leadScreenshots = pgTable(
  "lead_screenshots",
  {
    leadId: uuid("lead_id")
      .primaryKey()
      .references(() => leads.id, { onDelete: "cascade" }),
    userId: text("user_id").notNull(),
    image: bytea("image").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("lead_screenshots_user_idx").on(t.userId, t.createdAt)],
);

/** One run of paid checks over saved leads, in the background. */
export const leadChecks = pgTable(
  "lead_checks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    userId: text("user_id").notNull(),
    leadIds: uuid("lead_ids").array().notNull(),
    parts: text("parts").array().$type<CheckPart[]>().notNull(),
    // Pay again for parts checked recently.
    again: boolean("again").notNull().default(false),
    // The most this run may spend: the price shown when it was started.
    maxCostUsd: doublePrecision("max_cost_usd").notNull(),
    status: text("status").$type<RunStatus>().notNull().default("queued"),
    // Asked to stop. It ends once the calls under way are stored.
    stopping: boolean("stopping").notNull().default(false),
    done: integer("done").notNull().default(0),
    costUsd: doublePrecision("cost_usd").notNull().default(0),
    warnings: text("warnings").array().notNull().default(sql`'{}'::text[]`),
    error: text("error"),
    heartbeatAt: timestamp("heartbeat_at", { withTimezone: true }),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    index("lead_checks_project_idx").on(t.projectId, t.createdAt),
    // One at a time per project, so two started together cannot pay for the same leads.
    uniqueIndex("lead_checks_active_unique").on(t.projectId).where(sql`${t.status} in ('queued', 'running')`),
  ],
);

/** Each time the user contacted a saved lead or creator, as they recorded it. OpenReach sends nothing itself. */
export const contacts = pgTable(
  "contacts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    leadId: uuid("lead_id").references(() => leads.id, { onDelete: "cascade" }),
    creatorId: uuid("creator_id").references(() => creators.id, { onDelete: "cascade" }),
    channel: text("channel").$type<ContactChannel>().notNull(),
    note: text("note").notNull().default(""),
    contactedOn: date("contacted_on").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index("contacts_lead_idx").on(t.leadId),
    index("contacts_creator_idx").on(t.creatorId),
    index("contacts_project_idx").on(t.projectId, t.contactedOn),
    check("contacts_one_person", sql`num_nonnulls(${t.leadId}, ${t.creatorId}) = 1`),
  ],
);

export type LeadSearchParams = {
  /** Places "includedType", e.g. "plumber". */
  includedType?: string;
  minRating?: number;
  openNow?: boolean;
  priceLevels?: string[];
  region?: string;
  language?: string;
};

export type GridSpec = { latitude: number; longitude: number; size: number; spacingKm: number };

/**
 * A lead search: every query in every location (text mode), or every query from every point of a
 * grid (grid mode), each up to `pages` pages of 20. Runs in the background.
 */
export const leadSearches = pgTable(
  "lead_searches",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    userId: text("user_id").notNull(),
    name: text("name").notNull(),
    queries: text("queries").array().notNull(),
    locations: text("locations").array().notNull().default(sql`'{}'::text[]`),
    mode: text("mode").$type<"text" | "grid">().notNull().default("text"),
    grid: jsonb("grid").$type<GridSpec>(),
    pages: integer("pages").notNull().default(1),
    params: jsonb("params").$type<LeadSearchParams>().notNull().default({}),
    filters: jsonb("filters").$type<RuleGroup>(),
    // Save every place that passes the filters to the lead list as it is found.
    autoSave: boolean("auto_save").notNull().default(true),
    status: text("status").$type<RunStatus>().notNull().default("queued"),
    totalCalls: integer("total_calls").notNull().default(0),
    doneCalls: integer("done_calls").notNull().default(0),
    found: integer("found").notNull().default(0),
    matched: integer("matched").notNull().default(0),
    saved: integer("saved").notNull().default(0),
    costUsd: doublePrecision("cost_usd").notNull().default(0),
    error: text("error"),
    heartbeatAt: timestamp("heartbeat_at", { withTimezone: true }),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index("lead_searches_project_idx").on(t.projectId, t.createdAt)],
);

/** Every place a lead search found, whether or not it passed the filters. */
export const leadSearchPlaces = pgTable(
  "lead_search_places",
  {
    searchId: uuid("search_id")
      .notNull()
      .references(() => leadSearches.id, { onDelete: "cascade" }),
    placeId: text("place_id").notNull(),
    data: jsonb("data").$type<Lead>().notNull(),
    matched: boolean("matched").notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.searchId, t.placeId] })],
);

// ── Monitors: brand mentions and conversations ──────────────────────────────

export type MonitorKind = "brand" | "topic";

/**
 * A saved search across communities. `brand` monitors look for the terms (a product's name);
 * `topic` monitors look for people asking about a problem, with intent phrasings around the terms.
 */
export const monitors = pgTable(
  "monitors",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    kind: text("kind").$type<MonitorKind>().notNull(),
    name: text("name").notNull(),
    terms: text("terms").array().notNull(),
    excludes: text("excludes").array().notNull().default(sql`'{}'::text[]`),
    competitors: text("competitors").array().notNull().default(sql`'{}'::text[]`),
    sources: text("sources").array().notNull(),
    // Google results read per source search: 10 or 20 ($0.03 per 10 with site:).
    depth: integer("depth").notNull().default(10),
    aiScoring: boolean("ai_scoring").notNull().default(false),
    schedule: text("schedule").$type<Schedule>().notNull().default("daily"),
    active: boolean("active").notNull().default(true),
    lastRunAt: timestamp("last_run_at", { withTimezone: true }),
    // Per source: when its last complete search started (ISO). A source whose searches failed or were cancelled keeps
    // its old time, so the next run covers the gap. Null: from before this was tracked, so last_run_at stands in.
    searchedUntil: jsonb("searched_until").$type<Record<string, string>>(),
    nextRunAt: timestamp("next_run_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("monitors_project_idx").on(t.projectId), index("monitors_due_idx").on(t.nextRunAt)],
);

export const monitorRuns = pgTable(
  "monitor_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    monitorId: uuid("monitor_id")
      .notNull()
      .references(() => monitors.id, { onDelete: "cascade" }),
    projectId: uuid("project_id").notNull(),
    userId: text("user_id").notNull(),
    trigger: text("trigger").$type<"manual" | "schedule">().notNull().default("manual"),
    status: text("status").$type<RunStatus>().notNull().default("queued"),
    // Spending ceiling given for this run, if any.
    maxCostUsd: doublePrecision("max_cost_usd"),
    searchesTotal: integer("searches_total").notNull().default(0),
    searchesDone: integer("searches_done").notNull().default(0),
    found: integer("found").notNull().default(0),
    added: integer("added").notNull().default(0),
    costUsd: doublePrecision("cost_usd").notNull().default(0),
    // Searches that failed while the run went on, e.g. one source's API being down.
    warnings: text("warnings").array().notNull().default(sql`'{}'::text[]`),
    error: text("error"),
    heartbeatAt: timestamp("heartbeat_at", { withTimezone: true }),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    index("monitor_runs_monitor_idx").on(t.monitorId, t.createdAt),
    // One active run per monitor, whoever starts it.
    uniqueIndex("monitor_runs_active_unique").on(t.monitorId).where(sql`${t.status} in ('queued', 'running')`),
  ],
);

/** One page a monitor found. Seen again later, it is updated in place and keeps its status. */
export const mentions = pgTable(
  "mentions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    monitorId: uuid("monitor_id")
      .notNull()
      .references(() => monitors.id, { onDelete: "cascade" }),
    projectId: uuid("project_id").notNull(),
    url: text("url").notNull(),
    sourceId: text("source_id").notNull(),
    title: text("title").notNull(),
    snippet: text("snippet").notNull().default(""),
    community: text("community"),
    author: text("author"),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    comments: integer("comments"),
    score: integer("score"),
    intent: integer("intent").notNull().default(0),
    sentiment: text("sentiment").$type<Sentiment>().notNull().default("neutral"),
    signals: text("signals").array().notNull().default(sql`'{}'::text[]`),
    // Set by the optional AI pass: one line on why it matters, and whether it is relevant at all.
    // Rejected pages are kept, hidden from the feed, so a later run does not pay to score them again.
    aiNote: text("ai_note"),
    relevant: boolean("relevant").notNull().default(true),
    // Found with AI scoring on but not scored yet (cancelled, failed or over the ceiling); the next run scores it.
    aiPending: boolean("ai_pending").notNull().default(false),
    term: text("term"),
    status: text("status").$type<MentionStatus>().notNull().default("new"),
    firstRunId: uuid("first_run_id"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("mentions_unique").on(t.monitorId, t.url),
    index("mentions_project_idx").on(t.projectId, t.createdAt),
  ],
);

// ── Google reviews ──────────────────────────────────────────────────────────

/** A business whose new Google reviews are read on a schedule. */
export const reviewWatches = pgTable(
  "review_watches",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    placeId: text("place_id").notNull(),
    kind: text("kind").$type<ReviewWatchKind>().notNull(),
    name: text("name").notNull(),
    address: text("address"),
    rating: doublePrecision("rating"),
    totalReviews: integer("total_reviews"),
    schedule: text("schedule").$type<Schedule>().notNull().default("weekly"),
    // Set while a check is under way, so two cannot pay for the same reviews.
    checkingSince: timestamp("checking_since", { withTimezone: true }),
    lastCheckedAt: timestamp("last_checked_at", { withTimezone: true }),
    lastError: text("last_error"),
    lastFailedAt: timestamp("last_failed_at", { withTimezone: true }),
    nextRunAt: timestamp("next_run_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("review_watches_unique").on(t.projectId, t.placeId), index("review_watches_due_idx").on(t.nextRunAt)],
);

/** One Google review of a watched business. */
export const placeReviews = pgTable(
  "place_reviews",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    watchId: uuid("watch_id")
      .notNull()
      .references(() => reviewWatches.id, { onDelete: "cascade" }),
    projectId: uuid("project_id").notNull(),
    reviewId: text("review_id").notNull(),
    author: text("author"),
    rating: doublePrecision("rating"),
    text: text("text").notNull().default(""),
    url: text("url"),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    ownerAnswer: text("owner_answer"),
    status: text("status").$type<MentionStatus>().notNull().default("new"),
    // A reply the AI drafted. The user posts it on Google themselves.
    draft: text("draft"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("place_reviews_unique").on(t.watchId, t.reviewId), index("place_reviews_project_idx").on(t.projectId, t.createdAt)],
);

// ── Client reports ──────────────────────────────────────────────────────────

/** A month's results for a client, kept as they were when it was made. */
export const reports = pgTable(
  "reports",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    userId: text("user_id").notNull(),
    title: text("title").notNull(),
    note: text("note").notNull().default(""),
    fromDay: date("from_day").notNull(),
    toDay: date("to_day").notNull(),
    data: jsonb("data").$type<ReportData>().notNull(),
    // Anyone with this can read the report. Null: private.
    shareToken: text("share_token").unique(),
    createdAt: createdAt(),
  },
  (t) => [index("reports_project_idx").on(t.projectId, t.createdAt)],
);

/** The name and logo on an account's reports. */
export const reportBrands = pgTable("report_brands", {
  userId: text("user_id").primaryKey(),
  name: text("name"),
  logo: bytea("logo"),
  logoType: text("logo_type"),
  // The "Made with OpenReach" line.
  credit: boolean("credit").notNull().default(true),
});

/** A Slack channel or webhook told about news, a live CSV link, or a HubSpot account. */
export const connections = pgTable(
  "connections",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    kind: text("kind").$type<ConnectionKind>().notNull(),
    name: text("name").notNull(),
    // Encrypted: the address to post to, the feed's token or the HubSpot key. Each is a secret by itself.
    secretEnc: text("secret_enc").notNull(),
    signingEnc: text("signing_enc"),
    // Finds a feed by its link without storing the link readable.
    tokenHash: text("token_hash").unique(),
    hint: text("hint"),
    events: text("events").array().$type<ConnectionEvent[]>().notNull().default(sql`'{}'::text[]`),
    list: text("list").$type<FeedList>(),
    active: boolean("active").notNull().default(true),
    failures: integer("failures").notNull().default(0),
    lastOkAt: timestamp("last_ok_at", { withTimezone: true }),
    lastError: text("last_error"),
    // While a HubSpot export runs: two at once would add every company twice.
    busyUntil: timestamp("busy_until", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index("connections_project_idx").on(t.projectId)],
);

/** People the owner lets into a project. A row without a user is an invitation not yet accepted. */
export const projectMembers = pgTable(
  "project_members",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    // Lowercase. Only an account with this address can accept.
    email: text("email").notNull(),
    role: text("role").$type<MemberRole>().notNull(),
    userId: text("user_id"),
    // The invitation link's token, hashed; gone once accepted.
    tokenHash: text("token_hash").unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    acceptedAt: timestamp("accepted_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("project_members_email_unique").on(t.projectId, t.email), index("project_members_user_idx").on(t.userId)],
);
