import { z } from "zod";
import { extractEmails, hasOwnWebsite, type Lead, toLead } from "@openreach/shared";
import type { MapsCircle, MapsPriceLevel, YepApi } from "@openreach/yepapi";
import type { LeadSearchParams } from "../db/data-schema";

/**
 * Businesses from Google Maps. One text query returns up to 20 places a page and at most 3 pages
 * (60 places); a grid of biased searches goes past that for a whole city. Each page is $0.07.
 */

export const MAPS_PAGE_USD = 0.07;
export const MAPS_PAGE_SIZE = 20;
export const MAX_PAGES = 3;

export type PlacesQuery = {
  query: string;
  /** Appended as "in <location>": a city, region, postcode or neighbourhood. */
  location?: string | null;
  pages: number;
  params?: LeadSearchParams;
  bias?: MapsCircle;
};

export const queryText = (q: Pick<PlacesQuery, "query" | "location">) => (q.location?.trim() ? `${q.query.trim()} in ${q.location.trim()}` : q.query.trim());

export async function searchPlaces(yep: YepApi, q: PlacesQuery): Promise<{ leads: Lead[]; costUsd: number; pages: number; error?: unknown }> {
  const text = queryText(q);
  const leads: Lead[] = [];
  let costUsd = 0;
  let pageToken: string | undefined;
  let pages = 0;
  for (let page = 0; page < Math.min(q.pages, MAX_PAGES); page++) {
    let res: Awaited<ReturnType<YepApi["maps"]["search"]>>;
    try {
      res = await yep.maps.search({
        query: text,
        limit: MAPS_PAGE_SIZE,
        language: q.params?.language,
        region: q.params?.region,
        min_rating: q.params?.minRating,
        open_now: q.params?.openNow || undefined,
        included_type: q.params?.includedType || undefined,
        price_levels: q.params?.priceLevels?.length ? (q.params.priceLevels as MapsPriceLevel[]) : undefined,
        location_bias: q.bias,
        page_token: pageToken,
      });
    } catch (error) {
      // Pages already paid for are kept; the caller decides what the failure means.
      if (pages === 0) throw error;
      return { leads: dedupeLeads(leads), costUsd: Math.round(costUsd * 100) / 100, pages, error };
    }
    costUsd += res.costUsd;
    pages += 1;
    for (const place of res.data.results ?? []) leads.push(toLead(place, text));
    pageToken = res.data.nextPageToken || undefined;
    if (!pageToken) break;
  }
  // Google can repeat a place on a later page.
  return { leads: dedupeLeads(leads), costUsd: Math.round(costUsd * 100) / 100, pages };
}

/** Keeps the first copy of each place. */
export function dedupeLeads(leads: Lead[]): Lead[] {
  const seen = new Map<string, Lead>();
  for (const lead of leads) if (!seen.has(lead.placeId)) seen.set(lead.placeId, lead);
  return [...seen.values()];
}

/** /v1/scrape of the homepage. */
export const EMAIL_USD = 0.01;

/** Kept as a setting because callers send it; the email directory it could also name is gone from HybridAPI. */
export const emailMethod = z.enum(["website"], { error: 'Emails come from the homepage now: use method "website" or leave it out' }).default("website");

/**
 * Contact emails for a lead with its own website: what the homepage shows (a mailto or a written address).
 */
export async function findLeadEmails(yep: YepApi, lead: Lead): Promise<{ emails: string[]; costUsd: number }> {
  if (!lead.domain || !hasOwnWebsite(lead)) return { emails: [], costUsd: 0 };
  const res = await yep.scrape.page({ url: lead.website ?? `https://${lead.domain}`, format: "markdown" });
  const body = String(res.data.markdown ?? res.data.content ?? "");
  // Addresses on the business's own domain first; others (a gmail address) are often the owner's.
  const emails = extractEmails(body.replace(/mailto:/gi, " ")).sort((a, b) => Number(b.endsWith(`@${lead.domain}`)) - Number(a.endsWith(`@${lead.domain}`)));
  return { emails: emails.slice(0, 5), costUsd: res.costUsd };
}
