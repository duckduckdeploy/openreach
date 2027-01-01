import { hasOwnWebsite, type Lead } from "./leads";

/**
 * Why a business is worth contacting, in plain words, from facts that can be checked: what Google
 * Maps says, what its website does and what its reviews say. No AI: the same facts always give the
 * same reasons, and every one can be shown to the business.
 */

/** Each part of a check is paid for on its own, so each remembers when it was done. */
export type SpeedCheck = {
  at: string;
  /** 0-100, on a phone. */
  performance: number;
  seo: number;
  accessibility: number;
  /** Milliseconds until the main content shows. */
  largestPaintMs: number;
};
export type PageCheck = {
  at: string;
  /** Where the address led in the end. */
  url: string;
  https: boolean;
  /** False when too little text came back to say what the page lacks. */
  readable: boolean;
  /** Whether the page is set up for phone screens. */
  mobileReady: boolean;
  hasPhone: boolean;
  hasEmail: boolean;
  hasForm: boolean;
  /** Profiles linked from the homepage. */
  socials: string[];
  /** The latest year in a copyright line. */
  copyrightYear: number | null;
  /** What the site is built with, when its code says so. Missing on checks from before this was read. */
  platform?: string | null;
};
export type ReviewTheme = { id: ReviewThemeId; count: number; examples: string[] };
export type ReviewsCheck = {
  at: string;
  read: number;
  /** Reviews the business answered, of those read. */
  answered: number;
  themes: ReviewTheme[];
};
/** Estimates of what the whole domain gets from Google, per month. */
export type TrafficCheck = { at: string; visits: number; keywords: number; /** Other sites linking to it. */ linkingSites: number };
export type AdsCheck = { at: string; found: number; lastShown: string | null };
export type LeadCheck = { speed?: SpeedCheck; page?: PageCheck; reviews?: ReviewsCheck; ads?: AdsCheck; traffic?: TrafficCheck; screenshot?: { at: string } };

/** What a user can ask for. "website" is the speed test and the homepage. */
export const CHECK_PARTS = ["website", "screenshot", "reviews", "ads", "traffic"] as const;
export type CheckPart = (typeof CHECK_PARTS)[number];

const NOBODY = "\\b(?:no one|nobody|never|don't|didn't|doesn't|won't|wouldn't|not)(?: (?:ever|even|once))?";
const WHOSE = "(?: (?:the|their|my|our|us|any|a|your|me))?";
const MESSAGE = "(?: (?:phone|voice))? ?(?:phones?|calls?|messages?|e-?mails?|texts?|voicemails?)\\b";

/** Phrases that leave little doubt: "I will not return" and "never picked up the trash" are about something else. */
const THEMES = {
  calls: {
    label: "missed calls or no reply",
    weight: 25,
    pattern: new RegExp(
      [
        `${NOBODY} (?:answer(?:s|ed|ing)?|pick(?:s|ed|ing)? up)(?:${WHOSE}${MESSAGE}|(?= ?(?:[.,!?;)]|$|when\\b|or\\b|and\\b|after\\b)))`,
        `${NOBODY} return(?:s|ed|ing)?${WHOSE}${MESSAGE}`,
        `${NOBODY} (?:call|phone|text|email|get|got|gets|getting|hear|heard)(?:s|ed)?(?: (?:me|us))? back`,
        `${NOBODY} (?:respond|responds|responded|reply|replies|replied)\\b`,
        "\\b(?:(?:straight|goes|went) to voicemail|left (?:\\w+ )?(?:voicemails?|messages?)|unanswered|no response|no reply|no call ?back|can't get (?:a )?hold|can't reach|couldn't reach|unable to reach|ghosted)\\b",
      ].join("|"),
      "i",
    ),
  },
  late: { label: "lateness or missed appointments", weight: 15, pattern: /\b(no[- ]show|never showed|didn't show|did not show|showed up late|hours? late|days? late|late again|always late|stood (me|us) up|cancel+ed on (me|us)|missed (my|our|the) appointment|kept waiting|waited (for )?(over|more than|an|two|three|\d+) )/i },
  booking: { label: "trouble booking", weight: 20, pattern: /\b(hard|difficult|impossible|tried|trying|unable) to (book|schedule|make an appointment|get an appointment|reserve)|\b(online booking|booking (system|site|page)|website) ((is|was) (always )?(broken|down|useless|terrible|confusing)|(doesn't|does not|didn't|did not|won't|never|isn't|is not|wasn't|was not) work(s|ed|ing)?)\b/i },
  price: { label: "unexpected charges", weight: 10, pattern: /\b(hidden (fee|charge|cost)|overcharged|surprise (bill|fee|charge)|extra charge|more than (the )?(quote|quoted)|double the (price|quote)|price (changed|went up)|rip[- ]?off)/i },
  rude: { label: "rude service", weight: 8, pattern: /(?<!\b(?:not|never|isn't|wasn't|weren't|aren't)(?: at all| even| once| ever)? )\b(rude|unprofessional|disrespectful|dismissive|condescending|yelled at)\b/i },
} as const;
export type ReviewThemeId = keyof typeof THEMES;

/** A review's own words, cut short at a word. */
function excerpt(text: string, at: number): string {
  const from = Math.max(0, at - 60);
  const part = text.slice(from, at + 100).replace(/\s+/g, " ").trim();
  return `${from > 0 ? "…" : ""}${part}${at + 100 < text.length ? "…" : ""}`;
}

/** What unhappy customers (three stars or fewer) bring up. Counts reviews, not words. */
export function reviewThemes(reviews: { rating?: number | null; text?: string | null }[]): ReviewTheme[] {
  const found = new Map<ReviewThemeId, ReviewTheme>();
  for (const review of reviews) {
    if (!review.text || review.rating == null || review.rating > 3) continue;
    const text = review.text.slice(0, 3000).replace(/’/g, "'");
    for (const id of Object.keys(THEMES) as ReviewThemeId[]) {
      const match = THEMES[id].pattern.exec(text);
      if (!match) continue;
      const theme = found.get(id) ?? { id, count: 0, examples: [] };
      theme.count += 1;
      if (theme.examples.length < 2) theme.examples.push(excerpt(text, match.index));
      found.set(id, theme);
    }
  }
  return [...found.values()].sort((a, b) => b.count - a.count);
}

export type Reason = { id: string; text: string; weight: number };

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} seconds`;
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

/** The reasons to contact a lead, strongest first. Without a check, only what Google Maps shows. */
export function leadReasons(lead: Pick<Lead, "website" | "domain" | "rating" | "reviews" | "status">, check: LeadCheck = {}, now = new Date()): Reason[] {
  if (lead.status === "CLOSED_PERMANENTLY") return [];
  const reasons: Reason[] = [];
  const add = (id: string, weight: number, text: string) => reasons.push({ id, weight, text });
  const own = hasOwnWebsite(lead);

  if (!own) add("no-website", 40, lead.domain ? `No website of its own, only ${lead.domain}` : "No website");
  if (own && check.speed) {
    const { speed } = check;
    if (speed.performance < 50) add("slow", 25, `Slow on a phone: ${speed.performance} out of 100, main content after ${seconds(speed.largestPaintMs)}`);
    else if (speed.performance < 70) add("slow", 10, `Could be faster on a phone: ${speed.performance} out of 100`);
    if (speed.seo < 70) add("seo", 10, `Basic search engine setup is incomplete: ${speed.seo} out of 100`);
  }
  if (own && check.page) {
    const { page } = check;
    if (!page.https) add("no-https", 15, "Website has no secure connection, so browsers warn visitors");
    if (page.readable) {
      if (!page.mobileReady) add("not-mobile", 20, "Website is not set up for phone screens");
      if (!page.hasPhone && !page.hasEmail && !page.hasForm) add("no-contact", 15, "No phone number, email or form found on the homepage");
      else if (!page.hasPhone) add("no-phone", 5, "No phone number found on the homepage");
    }
    if (page.copyrightYear && page.copyrightYear <= now.getUTCFullYear() - 3) add("old-site", 8, `Homepage still says ${page.copyrightYear}`);
  }
  if (check.reviews) {
    const { reviews } = check;
    for (const theme of reviews.themes) {
      if (theme.count < 2) continue;
      add(`reviews-${theme.id}`, Math.min(THEMES[theme.id].weight, 6 + theme.count * 3), `${theme.count} of the last ${reviews.read} reviews mention ${THEMES[theme.id].label}`);
    }
    if (reviews.read >= 10 && reviews.answered / reviews.read < 0.2)
      add("unanswered", 10, reviews.answered === 0 ? `Answered none of its last ${reviews.read} reviews` : `Answered only ${reviews.answered} of its last ${reviews.read} reviews`);
  }
  if (own && check.traffic) {
    const { visits } = check.traffic;
    if (visits < 50) add("no-traffic", 15, visits < 10 ? "Almost nobody seems to find its website through Google search" : `Only about ${visits} visits a month from Google search, by estimate`);
  }
  if (check.ads?.found) add("ads", 15, `${plural(check.ads.found, "Google ad")} found for its website, so it seems to pay for customers already`);
  if (lead.rating != null && (lead.reviews ?? 0) >= 5 && lead.rating < 4) add("low-rating", 15, `Rated ${lead.rating.toFixed(1)} from ${plural(lead.reviews ?? 0, "review")}`);
  if ((lead.reviews ?? 0) < 10) add("few-reviews", 10, lead.reviews ? `Only ${plural(lead.reviews, "review")} on Google` : "No reviews on Google");
  return reasons.sort((a, b) => b.weight - a.weight);
}

/** 0-100: how much there is to talk about, not how likely the business is to buy. */
export const leadScore = (reasons: Reason[]) => Math.min(100, reasons.reduce((sum, reason) => sum + reason.weight, 0));

/** How to write to a lead. */
export const DRAFT_CHANNELS = ["email", "dm", "call"] as const;
export type DraftChannel = (typeof DRAFT_CHANNELS)[number];
export const DRAFT_LABELS: Record<DraftChannel, string> = { email: "Email", dm: "Direct message", call: "Call script" };
export type Draft = { subject: string | null; body: string; at: string };

/** Who the messages come from and how they should sound. Set per project. */
export type Outreach = { sender?: string; offer?: string; tone?: string };

/** How someone was contacted, for the history. */
export const CONTACT_CHANNELS = ["email", "dm", "call", "meeting", "other"] as const;
export type ContactChannel = (typeof CONTACT_CHANNELS)[number];
export const CONTACT_LABELS: Record<ContactChannel, string> = { email: "Email", dm: "Direct message", call: "Call", meeting: "Meeting", other: "Other" };
