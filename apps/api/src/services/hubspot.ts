import { leadReasons, NOT_OWN_SITE, websiteDomain } from "@openreach/shared";
import { and, eq, inArray, isNotNull, isNull, lt, or } from "drizzle-orm";
import { dataDb, schema } from "../db";
import { decrypt } from "../lib/crypto";
import { AppError } from "../lib/errors";
import { postJson } from "../lib/outbound";

type LeadRow = typeof schema.leads.$inferSelect;
type Company = { id?: unknown; objectWriteTraceId?: unknown; properties?: Record<string, unknown> };

const API = "https://api.hubapi.com/crm/objects/2026-09/companies";
const BATCH = 100;
/** One search takes at most 3,000 characters. */
const SEARCH_VALUES = 30;
const SEARCH_CHARS = 2000;
/** HubSpot allows five searches a second. */
const SEARCH_PAUSE_MS = 250;
/** No new request after this long: what is left is reported, and the next press goes on from there. */
const TIME_MS = 55_000;
/** A new company can take a while to be found by search. Until then an unconfirmed one is not sent again. */
const SETTLE_MS = 10 * 60_000;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
/** HubSpot may have done what was asked: there was no answer, or none that could be read. */
class Unconfirmed extends AppError {}
/** HubSpot refused the content of the request and did nothing. */
class Refused extends AppError {}

async function call(token: string, path: string, body: unknown): Promise<Company[]> {
  for (let attempt = 0; ; attempt += 1) {
    const reply = await postJson(`${API}${path}`, JSON.stringify(body), { headers: { authorization: `Bearer ${token}` }, timeoutMs: 20_000, maxBytes: 5_000_000 }).catch(() => {
      throw new Unconfirmed(502, "hubspot_error", "HubSpot did not answer.");
    });
    if (reply.status === 401) throw new AppError(400, "hubspot_key_invalid", "HubSpot did not accept the key. Make a new one and connect again.");
    if (reply.status === 403) throw new AppError(400, "hubspot_key_invalid", "The HubSpot key may not read and write companies. Give it crm.objects.companies.read and crm.objects.companies.write.");
    if (reply.status === 429) {
      if (attempt < 2) {
        await sleep(Math.min(10, reply.retryAfter ?? 1 + attempt) * 1000);
        continue;
      }
      throw new AppError(429, "hubspot_busy", "HubSpot is taking no more requests for now. Try again in a minute.");
    }
    if (reply.status >= 500) throw new Unconfirmed(502, "hubspot_error", `HubSpot answered ${reply.status}.`);
    if (reply.status < 200 || reply.status >= 300) throw new Refused(502, "hubspot_error", `HubSpot answered ${reply.status}.`);
    try {
      const { results } = JSON.parse(reply.text) as { results?: unknown };
      return Array.isArray(results) ? (results as Company[]) : [];
    } catch {
      throw new Unconfirmed(502, "hubspot_error", "HubSpot sent an answer that could not be read.");
    }
  }
}

const lower = (value: unknown) => String(value ?? "").trim().toLowerCase();
const digits = (value: unknown) => String(value ?? "").replace(/\D/g, "");
/** The business's own website, the same way however the lead was saved; null for none, or a page on Facebook and the like. */
const domainOf = (lead: LeadRow) => {
  const domain = websiteDomain(lead.domain || lead.website);
  return domain && !NOT_OWN_SITE.test(domain) ? domain : null;
};

/** A key that can search companies; anything else says why not. */
export const checkHubspotKey = (token: string) => call(token, "/search", { filterGroups: [], properties: ["domain"], limit: 1 });

/**
 * Adds leads to HubSpot as companies. Only adds: a company already there is left as it is, so nothing
 * the user wrote in HubSpot is overwritten. HubSpot itself would take the same company twice, so:
 * one export runs at a time, a lead is marked as sent before it is, and one HubSpot never confirmed,
 * or that went to an earlier connection, is looked for by name before it is sent again.
 */
export async function exportToHubspot(projectId: string, ids: string[]) {
  const c = schema.connections;
  const mine = and(eq(c.projectId, projectId), eq(c.kind, "hubspot"));
  const [connection] = await dataDb
    .update(c)
    .set({ busyUntil: new Date(Date.now() + TIME_MS + 120_000) })
    .where(and(mine, or(isNull(c.busyUntil), lt(c.busyUntil, new Date()))))
    .returning();
  if (!connection) {
    const [busy] = await dataDb.select({ id: c.id }).from(c).where(mine).limit(1);
    if (busy) throw new AppError(409, "export_running", "Leads are already being added to HubSpot. Try again when that is done.");
    throw new AppError(400, "hubspot_not_connected", "Connect HubSpot on the project's Connections page first.");
  }
  const counts = { added: 0, already: 0, unconfirmed: 0, refused: 0, left: 0 };
  let problem: string | null = null;
  try {
    await run(connection, projectId, ids, counts);
    return counts;
  } catch (error) {
    problem = error instanceof AppError ? error.message : "The export stopped because of an error.";
    if (error instanceof AppError && counts.added) throw new AppError(error.status, error.code, `${counts.added} added, then: ${error.message}`);
    throw error;
  } finally {
    await dataDb.update(c).set({ busyUntil: null, lastError: problem, ...(problem ? {} : { lastOkAt: new Date() }) }).where(eq(c.id, connection.id));
  }
}

async function run(connection: typeof schema.connections.$inferSelect, projectId: string, ids: string[], counts: Record<"added" | "already" | "unconfirmed" | "refused" | "left", number>) {
  const token = decrypt(connection.secretEnc);
  const until = Date.now() + TIME_MS;
  const l = schema.leads;
  const link = (rows: LeadRow[], hubspotId: string) => dataDb.update(l).set({ hubspotId, hubspotFor: connection.id }).where(inArray(l.id, rows.map((row) => row.id)));

  const waiting: LeadRow[] = [];
  for (const lead of await dataDb.select().from(l).where(and(eq(l.projectId, projectId), inArray(l.id, ids)))) {
    const here = lead.hubspotFor === connection.id;
    if (here && lead.hubspotId) counts.already += 1;
    else if (here && lead.hubspotSentAt && Date.now() - lead.hubspotSentAt.getTime() < SETTLE_MS) counts.unconfirmed += 1;
    else waiting.push(lead);
  }
  counts.left = waiting.length;
  const found = async (rows: LeadRow[], hubspotId: string) => {
    await link(rows, hubspotId);
    counts.already += rows.length;
    counts.left -= rows.length;
  };

  // By website. Leads of this project already there count too: a company just added is not found by search yet.
  const byDomain = new Map<string, LeadRow[]>();
  for (const lead of waiting) {
    const domain = domainOf(lead);
    if (domain) byDomain.set(domain, [...(byDomain.get(domain) ?? []), lead]);
  }
  const linked = await dataDb.select().from(l).where(and(eq(l.projectId, projectId), eq(l.hubspotFor, connection.id), isNotNull(l.hubspotId)));
  const sent = await dataDb.select().from(l).where(and(eq(l.projectId, projectId), eq(l.hubspotFor, connection.id), isNull(l.hubspotId), isNotNull(l.hubspotSentAt)));
  for (const lead of linked) {
    const rows = byDomain.get(domainOf(lead) ?? "");
    if (!rows) continue;
    byDomain.delete(domainOf(lead)!);
    await found(rows, lead.hubspotId!);
  }
  // A branch whose sister was sent and not confirmed waits with it.
  for (const lead of sent) {
    const rows = Date.now() - lead.hubspotSentAt!.getTime() < SETTLE_MS && byDomain.get(domainOf(lead) ?? "");
    if (!rows) continue;
    byDomain.delete(domainOf(lead)!);
    counts.unconfirmed += rows.length;
    counts.left -= rows.length;
  }
  for (const values of parts([...byDomain.keys()])) {
    if (Date.now() > until) return;
    for (const company of await call(token, "/search", { filterGroups: [{ filters: [{ propertyName: "domain", operator: "IN", values }] }], properties: ["domain"], limit: 200 })) {
      const domain = websiteDomain(String(company.properties?.domain ?? ""));
      const rows = domain ? byDomain.get(domain) : undefined;
      if (!rows || !company.id) continue;
      byDomain.delete(domain!);
      await found(rows, String(company.id));
    }
    await sleep(SEARCH_PAUSE_MS);
  }

  // By name and address or phone: only those sent before, since two businesses can share a name.
  let groups = [...byDomain.values(), ...waiting.filter((lead) => !domainOf(lead)).map((lead) => [lead])];
  const unsure = groups.filter(([lead]) => lead!.hubspotSentAt || lead!.hubspotId);
  for (const values of parts([...new Set(unsure.map(([lead]) => lower(lead!.name)))])) {
    if (Date.now() > until) return;
    for (const company of await call(token, "/search", { filterGroups: [{ filters: [{ propertyName: "name", operator: "IN", values }] }], properties: ["name", "address", "phone"], limit: 200 })) {
      const { name, address, phone } = company.properties ?? {};
      const rows = groups.find(([lead]) => unsure.some((one) => one[0] === lead) && lower(lead!.name) === lower(name) && (lower(lead!.address) === lower(address) || (digits(phone) !== "" && digits(lead!.phone) === digits(phone))));
      if (!rows || !company.id) continue;
      groups = groups.filter((group) => group !== rows);
      await found(rows, String(company.id));
    }
    await sleep(SEARCH_PAUSE_MS);
  }

  const create = async (batch: LeadRow[][]): Promise<void> => {
    if (Date.now() > until) return;
    const rows = batch.flat();
    await dataDb.update(l).set({ hubspotId: null, hubspotFor: connection.id, hubspotSentAt: new Date() }).where(inArray(l.id, rows.map((row) => row.id)));
    let made: Company[];
    try {
      made = await call(token, "/batch/create", {
        inputs: batch.map(([lead]) => ({
          objectWriteTraceId: lead!.id,
          associations: [],
          properties: Object.fromEntries(
            Object.entries({ name: lead!.name, domain: domainOf(lead!), phone: lead!.phone, address: lead!.address, description: leadReasons(lead!.data, lead!.checks).slice(0, 5).map((reason) => reason.text).join(". ") }).filter(([, value]) => value),
          ),
        })),
      });
    } catch (error) {
      if (error instanceof Unconfirmed) {
        counts.unconfirmed += rows.length;
        counts.left -= rows.length;
        throw new AppError(error.status, error.code, `${error.message} Some leads may have been added: press again in ten minutes, and none is added twice.`);
      }
      // Nothing was added, so nothing has to be looked for.
      await dataDb.update(l).set({ hubspotSentAt: null }).where(inArray(l.id, rows.map((row) => row.id)));
      if (!(error instanceof Refused)) throw error;
      // One bad value refuses them all: find it by halves.
      if (batch.length > 1) {
        const half = Math.ceil(batch.length / 2);
        await create(batch.slice(0, half));
        return create(batch.slice(half));
      }
      counts.refused += rows.length;
      counts.left -= rows.length;
      return;
    }
    for (const group of batch) {
      const lead = group[0]!;
      const company = made.find((one) => one.id && (one.objectWriteTraceId === lead.id || (!one.objectWriteTraceId && lower(one.properties?.name) === lower(lead.name) && lower(one.properties?.domain) === (domainOf(lead) ?? ""))));
      if (company) {
        await link(group, String(company.id));
        counts.added += 1;
        counts.already += group.length - 1;
      } else counts.unconfirmed += group.length;
      counts.left -= group.length;
    }
  };
  // Same-named businesses without a website go in separate requests, so each answer belongs to one of them.
  while (groups.length && Date.now() <= until) {
    const taken = new Set<string>();
    const batch = groups.filter(([lead]) => {
      const key = `${lower(lead!.name)} ${domainOf(lead!) ?? ""}`;
      if (taken.size >= BATCH || taken.has(key)) return false;
      return taken.add(key);
    });
    groups = groups.filter((group) => !batch.includes(group));
    await create(batch);
  }
}

/** Values in searches small enough for HubSpot. */
function parts(values: string[]): string[][] {
  const list: string[][] = [];
  let size = 0;
  for (const value of values) {
    const last = list.at(-1);
    size += value.length + 3;
    if (last && last.length < SEARCH_VALUES && size <= SEARCH_CHARS) last.push(value);
    else {
      list.push([value]);
      size = value.length + 3;
    }
  }
  return list;
}
