import { hasOwnWebsite, leadReasons } from "@openreach/shared";
import { and, eq, inArray } from "drizzle-orm";
import { dataDb, schema } from "../db";
import { decrypt } from "../lib/crypto";
import { AppError } from "../lib/errors";
import { postJson } from "../lib/outbound";

type LeadRow = typeof schema.leads.$inferSelect;
type Company = { id?: unknown; properties?: Record<string, unknown> };

const API = "https://api.hubapi.com/crm/objects/2026-09/companies";
const BATCH = 100;
/** Few enough domains that one search stays under HubSpot's 3,000 characters. */
const SEARCH_BATCH = 30;

async function call(token: string, path: string, body: unknown): Promise<{ results: Company[]; partial: boolean }> {
  const reply = await postJson(`${API}${path}`, JSON.stringify(body), { headers: { authorization: `Bearer ${token}` }, timeoutMs: 20_000, maxBytes: 5_000_000 }).catch(() => {
    throw new AppError(502, "hubspot_error", "HubSpot could not be reached. Try again in a moment.");
  });
  if (reply.status === 401) throw new AppError(400, "hubspot_key_invalid", "HubSpot did not accept the key. Make a new one and connect again.");
  if (reply.status === 403) throw new AppError(400, "hubspot_key_invalid", "The HubSpot key may not read and write companies. Give it crm.objects.companies.read and crm.objects.companies.write.");
  if (reply.status === 429 || reply.status === 423) throw new AppError(429, "hubspot_busy", "HubSpot is taking no more requests for now. Try again in a minute.");
  if (reply.status < 200 || reply.status >= 300) throw new AppError(502, "hubspot_error", `HubSpot answered ${reply.status}. Nothing more was added.`);
  try {
    const json = JSON.parse(reply.text) as { results?: unknown };
    return { results: Array.isArray(json.results) ? (json.results as Company[]) : [], partial: reply.status === 207 };
  } catch {
    throw new AppError(502, "hubspot_error", "HubSpot sent an answer that could not be read.");
  }
}

const chunks = <T>(list: T[], size: number) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));
const domainOf = (lead: LeadRow) => (hasOwnWebsite(lead.data) ? (lead.domain?.toLowerCase() ?? null) : null);
const key = (name: unknown, domain: unknown) => (domain ? `d:${String(domain).toLowerCase()}` : `n:${String(name)}`);

/** A key that can search companies; anything else says why not. */
export const checkHubspotKey = (token: string) => call(token, "/search", { filterGroups: [], properties: ["domain"], limit: 1 });

/**
 * Adds leads to HubSpot as companies. Only adds: a company already there, by website or from an
 * earlier export, is left as it is, so nothing the user wrote in HubSpot is overwritten.
 */
export async function exportToHubspot(projectId: string, ids: string[]) {
  const [connection] = await dataDb.select().from(schema.connections).where(and(eq(schema.connections.projectId, projectId), eq(schema.connections.kind, "hubspot"))).limit(1);
  if (!connection) throw new AppError(400, "hubspot_not_connected", "Connect HubSpot on the project's Connections page first.");
  const token = decrypt(connection.secretEnc);
  const leads = await dataDb.select().from(schema.leads).where(and(eq(schema.leads.projectId, projectId), inArray(schema.leads.id, ids)));
  const waiting = leads.filter((lead) => !lead.hubspotId);
  const save = (lead: LeadRow, hubspotId: string) => dataDb.update(schema.leads).set({ hubspotId }).where(eq(schema.leads.id, lead.id));
  let added = 0;
  let already = leads.length - waiting.length;
  try {
    const known = new Map<string, string>();
    const domains = [...new Set(waiting.map(domainOf).filter((domain) => domain !== null))];
    for (const values of chunks(domains, SEARCH_BATCH)) {
      const { results } = await call(token, "/search", { filterGroups: [{ filters: [{ propertyName: "domain", operator: "IN", values }] }], properties: ["domain"], limit: 200 });
      for (const company of results) if (company.properties?.domain) known.set(String(company.properties.domain).toLowerCase(), String(company.id));
    }
    const fresh: LeadRow[] = [];
    const taken = new Set<string>();
    const twins: LeadRow[] = [];
    for (const lead of waiting) {
      const domain = domainOf(lead);
      const existing = domain && known.get(domain);
      if (existing) {
        await save(lead, existing);
        already += 1;
      } else if (taken.has(key(lead.name, domain))) twins.push(lead);
      else {
        taken.add(key(lead.name, domain));
        fresh.push(lead);
      }
    }
    for (const batch of chunks(fresh, BATCH)) {
      const { results } = await call(token, "/batch/create", {
        inputs: batch.map((lead) => ({
          associations: [],
          properties: Object.fromEntries(
            Object.entries({ name: lead.name, domain: domainOf(lead), phone: lead.phone, address: lead.address, description: leadReasons(lead.data, lead.checks).slice(0, 5).map((reason) => reason.text).join(". ") }).filter(([, value]) => value),
          ),
        })),
      });
      const made = new Map(results.filter((company) => company.id).map((company) => [key(company.properties?.name, company.properties?.domain), String(company.id)]));
      for (const lead of batch) {
        const id = made.get(key(lead.name, domainOf(lead)));
        if (!id) continue;
        await save(lead, id);
        added += 1;
      }
    }
    await dataDb.update(schema.connections).set({ lastOkAt: new Date(), lastError: null }).where(eq(schema.connections.id, connection.id));
    // Branches with one website are one company to HubSpot; same-named ones without a site go one at a time.
    return { added, already, notAdded: leads.length - added - already, sameCompany: twins.length };
  } catch (error) {
    const message = error instanceof Error ? error.message : "HubSpot could not be reached.";
    await dataDb.update(schema.connections).set({ lastError: message }).where(eq(schema.connections.id, connection.id));
    if (error instanceof AppError && added) throw new AppError(error.status, error.code, `${added} added, then: ${error.message}`);
    throw error;
  }
}
