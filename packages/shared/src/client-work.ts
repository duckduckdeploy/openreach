import type { PipelineStatus, Schedule } from "./index";

/** Whose Google reviews are watched: the project's own business, or a competitor's. */
export const REVIEW_WATCH_KINDS = ["own", "competitor"] as const;
export type ReviewWatchKind = (typeof REVIEW_WATCH_KINDS)[number];

export const SUMMARY_SCHEDULES = ["off", "daily", "weekly"] as const;
/** How often the account gets an email about what is new. */
export type SummarySchedule = (typeof SUMMARY_SCHEDULES)[number];

/** Schedules a review watch can have. */
export const REVIEW_SCHEDULES = ["manual", "daily", "weekly", "monthly"] as const satisfies readonly Schedule[];

export const REPORT_SECTIONS = ["mentions", "conversations", "reviews", "leads", "creators"] as const;
export type ReportSection = (typeof REPORT_SECTIONS)[number];
export const REPORT_SECTION_LABELS: Record<ReportSection, string> = {
  mentions: "Brand mentions",
  conversations: "Customer conversations",
  reviews: "Google reviews",
  leads: "Leads",
  creators: "Creators",
};

/** A count for the report's period, and for the same number of days before it. */
export type ReportCount = { now: number; before: number };
export type ReportLink = { title: string; url: string; place: string; on: string };
export type ReportFeed = { found: ReportCount; replied: number; positive: number; negative: number; places: { name: string; count: number }[]; top: ReportLink[] };
export type ReportPeople = { added: ReportCount; contacted: ReportCount; stages: Partial<Record<PipelineStatus, number>> };
export type ReportPlace = { name: string; rating: number | null; total: number | null; added: number; average: number | null };

/**
 * What a client report says, as it was when the report was made. It is shown to people outside the
 * account, so it holds no notes, contact details, scores, drafts or costs, and no reviewer's name.
 */
export type ReportData = {
  project: string;
  mentions?: ReportFeed;
  conversations?: ReportFeed;
  reviews?: { own: (ReportPlace & { answered: number; latest: { rating: number | null; text: string; on: string }[] })[]; competitors: ReportPlace[] };
  leads?: ReportPeople;
  creators?: ReportPeople & { top: { name: string; platform: string; url: string; followers: number | null }[] };
};

/** Where a new project could start, read from its website. Null or empty: not a fit for this product. */
export type FirstSearches = {
  /** A niche to search creators for. */
  creators: string | null;
  /** The kind of business that buys it, and a place when the product is local. */
  leads: { query: string; place: string | null } | null;
  /** Problems it solves, in a buyer's words. */
  conversations: string[];
};

/** What the app suggests for a project after reading its website. */
export type WebsiteSummary = { domain: string; name: string; description: string; keywords: string[]; competitors: string[]; firstSearches: FirstSearches };
