import { type AdsCheck, type CheckPart, extractEmails, hasOwnWebsite, type Lead, type LeadCheck, type PageCheck, type ReviewsCheck, reviewThemes, type SpeedCheck, type TrafficCheck } from "@openreach/shared";
import { estimateCost, type YepApi } from "@openreach/yepapi";

/** One thing to buy. "website" is two of them, so a failed half can be bought again on its own. */
export type Step = "speed" | "page" | "screenshot" | "reviews" | "ads" | "traffic";

const STEPS: Record<CheckPart, Step[]> = { website: ["speed", "page"], screenshot: ["screenshot"], reviews: ["reviews"], ads: ["ads"], traffic: ["traffic"] };
export const REVIEWS_READ = 100;
/** How long a check counts as current; asking again sooner costs nothing unless `again` is set. */
export const FRESH_DAYS = 30;
const SLOW_CALL = { timeoutMs: 120_000 };

const reviewsUsd = estimateCost("/v1/maps/reviews", { place_id: "x", depth: REVIEWS_READ });
export const STEP_USD: Record<Step, { min: number; max: number }> = {
  speed: { min: 0.05, max: 0.05 },
  page: { min: 0.01, max: 0.01 },
  screenshot: { min: 0.02, max: 0.02 },
  reviews: { min: reviewsUsd.min, max: reviewsUsd.max ?? reviewsUsd.min },
  ads: { min: 0.01, max: 0.01 },
  traffic: { min: 0.02, max: 0.02 },
};

/** Sites many businesses share: ads found for one of these are the platform's own. */
const SHARED_SITE = /(^|\.)(wixsite|squarespace|square|godaddysites|weebly|wordpress|blogspot|google|myshopify|booksy|vagaro|fresha|opentable|resy|doordash|ubereats|grubhub|toasttab|styleseat|glossgenius|schedulicity|mindbodyonline|setmore|calendly|booking|airbnb|tripadvisor|yell|thumbtack|angi|homeadvisor)\.(com|site|net|co\.uk)$/;

/** What is left to buy for a lead: parts it has no current answer for and that apply to it. */
export function pendingSteps(lead: Pick<Lead, "domain" | "reviews">, checks: LeadCheck, parts: CheckPart[], again: boolean, now = Date.now()): Step[] {
  return [...new Set(parts.flatMap((part) => STEPS[part]))].filter((step) => {
    // A business without a website or reviews has nothing there to read.
    if (step === "reviews" ? !lead.reviews : !hasOwnWebsite(lead) || ((step === "ads" || step === "traffic") && SHARED_SITE.test(lead.domain ?? ""))) return false;
    const at = checks[step]?.at;
    return again || !at || now - Date.parse(at) > FRESH_DAYS * 86_400_000;
  });
}

const cents = (usd: number) => Math.round(usd * 100) / 100;
export const priceOf = (steps: Step[]) => ({ min: cents(steps.reduce((sum, step) => sum + STEP_USD[step].min, 0)), max: cents(steps.reduce((sum, step) => sum + STEP_USD[step].max, 0)) });

/** Scripts and styles can be most of a page, so they go first and what is left is cut. */
const MAX_HTML = 3_000_000;
const MAX_VISIBLE = 400_000;

/** Removes whole elements such as scripts. Plain searching, as a pattern would be slow on a hostile page. */
function without(html: string, tag: string): string {
  const lower = html.toLowerCase();
  let out = "";
  let from = 0;
  while (true) {
    const open = lower.indexOf(`<${tag}`, from);
    if (open < 0) return out + html.slice(from);
    out += html.slice(from, open);
    const close = lower.indexOf(`</${tag}`, open);
    if (close < 0) return out;
    const end = lower.indexOf(">", close);
    if (end < 0) return out;
    from = end + 1;
  }
}

const SOCIALS = ["facebook.com", "instagram.com", "linkedin.com", "tiktok.com", "youtube.com", "x.com", "twitter.com"];

/** The year a homepage's copyright line stops at; null when there is none or it may run to today. */
function copyrightYear(text: string): number | null {
  const years: number[] = [];
  for (const [, between = "", first, range, last] of text.matchAll(/(?:©|copyright)([^0-9]{0,40})((?:19|20)\d{2})(?:\s{0,3}(-|–|—|to\b)\s{0,3}((?:19|20)\d{2})?)?/gi)) {
    if (/\b(?:est|since|founded|established)\b/i.test(between)) continue;
    // "2015 - Present", or a year a script fills in.
    if (range && !last) return null;
    years.push(Number(last ?? first));
  }
  return years.length ? Math.max(...years) : null;
}

/** Marks each website builder leaves in its pages. Addresses it serves files from, or its own generator line. */
const PLATFORMS: [name: string, mark: RegExp][] = [
  ["Wix", /static\.wixstatic\.com|static\.parastorage\.com/i],
  ["Squarespace", /static1\.squarespace\.com|assets\.squarespace\.com/i],
  ["Shopify", /cdn\.shopify\.com/i],
  ["Webflow", /data-wf-(site|page)=/i],
  ["GoDaddy", /img1\.wsimg\.com/i],
  ["Weebly", /cdn\d?\.editmysite\.com/i],
  ["Duda", /\.multiscreensite\.com|irp\.cdn-website\.com/i],
  ["WordPress", /\/wp-(content|includes)\//i],
  ["Joomla", /content=["']joomla!/i],
  ["Drupal", /content=["']drupal \d/i],
];

/** What a homepage's HTML shows a visitor. Only reports something missing when the page could be read. */
export function readHomepage(html: string, finalUrl: string, lead: Pick<Lead, "phone">, at = new Date().toISOString()): { page: PageCheck; emails: string[] } {
  const raw = html.slice(0, MAX_HTML);
  const shown = without(without(raw, "script"), "style");
  const cut = html.length > MAX_HTML || shown.length > MAX_VISIBLE;
  const visible = shown.slice(0, MAX_VISIBLE);
  const text = visible.replace(/<[^<>]{0,3000}>/g, " ").replace(/&nbsp;/g, " ").replace(/&(?:copy|#169|#xa9);/gi, "©").replace(/&(?:[nm]dash|#821[12]|#x201[34]);/gi, "-");
  const digits = text.replace(/\D/g, "");
  const ownNumber = (lead.phone ?? "").replace(/\D/g, "").slice(-7);
  const emails = extractEmails(visible.replace(/mailto:/gi, " "));
  return {
    page: {
      at,
      url: finalUrl.slice(0, 2000),
      https: /^https:/i.test(finalUrl),
      readable: !cut && text.replace(/\s+/g, " ").trim().length >= 300,
      mobileReady: /<meta[^<>]{0,300}viewport/i.test(raw),
      // Search engines read a number from structured data, which sits in a script.
      hasPhone: /tel:/i.test(visible) || /"telephone"/i.test(raw) || (ownNumber.length === 7 && digits.includes(ownNumber)) || /\+?\d[\d().\s-]{7,16}\d/.test(text),
      hasEmail: /mailto:/i.test(raw) || emails.length > 0,
      hasForm: (/<form/i.test(raw) && /<textarea|type=["']?(email|tel)/i.test(raw)) || /calendly\.com|hsforms|typeform\.com|jotform|acuityscheduling/i.test(raw),
      socials: SOCIALS.filter((host) => new RegExp(`(//|\\.)${host.replace(".", "\\.")}/`, "i").test(visible)),
      copyrightYear: copyrightYear(text),
      platform: PLATFORMS.find(([, mark]) => mark.test(raw))?.[0] ?? null,
    },
    emails: emails.slice(0, 5),
  };
}

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const MAX_IMAGE_BYTES = 4_000_000;
/** An ordinary phone. */
const PHONE = { width: 390, height: 844 };

export type StepResult = { costUsd: number; checks: LeadCheck; emails?: string[]; image?: Buffer; warning?: string };

/** Buys one step for one lead. Throws when it could not be done; failed calls are not charged. */
export async function runStep(yep: YepApi, step: Step, lead: Lead, market: { adsLocation: number }): Promise<StepResult> {
  const at = new Date().toISOString();
  const url = lead.website && /^https?:\/\//i.test(lead.website) ? lead.website : `https://${lead.domain}`;
  if (step === "speed") {
    const { data, costUsd } = await yep.onpage.lighthouse({ url, device: "mobile" }, SLOW_CALL);
    if (typeof data.performanceScore !== "number") throw new Error("the speed test gave no result");
    const score = (value: number | undefined) => Math.round((value ?? 1) * 100);
    const speed: SpeedCheck = { at, performance: score(data.performanceScore), seo: score(data.seoScore), accessibility: score(data.accessibilityScore), largestPaintMs: Math.round(data.largestContentfulPaint ?? 0) };
    return { costUsd, checks: { speed } };
  }
  if (step === "page") {
    const { data, costUsd } = await yep.scrape.page({ url, format: "html" }, SLOW_CALL);
    const html = String(data.content ?? data.html ?? "");
    // An error page says nothing about the site. It was charged, so it is kept as unreadable.
    const { page, emails } = readHomepage(data.statusCode >= 400 ? "" : html, data.url || url, lead, at);
    // An http address that came back unchanged may be only what we asked for, not where it led.
    if (page.url === url) page.https = true;
    return { costUsd, checks: { page }, emails };
  }
  if (step === "screenshot") {
    const { data, costUsd } = await yep.scrape.screenshot({ url, ...PHONE }, SLOW_CALL);
    const image = Buffer.from(data.image ?? "", "base64");
    const usable = image.length <= MAX_IMAGE_BYTES && image.subarray(0, 8).equals(PNG);
    return usable ? { costUsd, checks: { screenshot: { at } }, image } : { costUsd, checks: {}, warning: "no usable screenshot came back, though it was charged" };
  }
  if (step === "reviews") {
    // English, whatever the market: Google translates, and the phrases counted are English.
    const { data, costUsd } = await yep.maps.reviews({ place_id: lead.placeId, sort_by: "newest", depth: REVIEWS_READ, language: "en" }, SLOW_CALL);
    const list = data.reviews ?? [];
    const reviews: ReviewsCheck = { at, read: list.length, answered: list.filter((review) => review.ownerAnswer).length, themes: reviewThemes(list) };
    return { costUsd, checks: { reviews } };
  }
  if (step === "traffic") {
    const { data, costUsd } = await yep.domain.metrics({ domain: lead.domain as string }, SLOW_CALL);
    const all = data.domainMetrics;
    // Charged, but no figures is not the same as no visitors.
    if (typeof all?.traffic !== "number") return { costUsd, checks: {}, warning: "no search traffic figures came back, though they were charged" };
    const traffic: TrafficCheck = { at, visits: Math.round(all.traffic), keywords: all.organicKeywords ?? 0, linkingSites: all.refDomains ?? 0 };
    return { costUsd, checks: { traffic } };
  }
  const { data, costUsd } = await yep.serp.googleAds({ query: lead.domain as string, location_code: market.adsLocation }, SLOW_CALL);
  const shown = (data.results ?? []).map((row) => Date.parse((row.data?.lastShown ?? "").replace(" +00:00", "Z").replace(" ", "T"))).filter(Number.isFinite);
  const last = shown.length ? Math.max(...shown) : null;
  // Ads that stopped months ago are not a reason to call.
  const current = last != null && Date.now() - last < 60 * 86_400_000;
  const ads: AdsCheck = { at, found: current ? Math.max(data.totalResults ?? 0, shown.length) : 0, lastShown: last == null ? null : new Date(last).toISOString() };
  return { costUsd, checks: { ads } };
}
