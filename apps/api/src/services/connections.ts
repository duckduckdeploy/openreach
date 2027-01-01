import { createHmac, randomBytes } from "node:crypto";
import { CONNECTION_EVENTS, type ConnectionEvent, FEED_LISTS, hasOwnWebsite, leadReasons } from "@openreach/shared";
import { and, count, desc, eq, gte, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { dataDb, schema } from "../db";
import { env } from "../env";
import { enqueue } from "../jobs/queue";
import { decrypt, encrypt, sha256 } from "../lib/crypto";
import { AppError, badRequest, notFound } from "../lib/errors";
import { safeError } from "../lib/log";
import { postJson, type Reply, webhookUrl } from "../lib/outbound";

export type Connection = typeof schema.connections.$inferSelect;
type Project = typeof schema.projects.$inferSelect;

const MAX_PER_PROJECT = 20;
/** Turned off after this many failures in a row, so a channel deleted long ago is not called forever. */
const GIVE_UP_AFTER = 10;
const ITEMS = 5;

const events = z.array(z.enum(CONNECTION_EVENTS)).min(1).transform((list) => [...new Set(list)]);
const name = z.string().trim().min(1).max(100);
export const connectionInput = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("slack"), name: name.default("Slack"), url: z.string().trim().max(500), events: events.default([...CONNECTION_EVENTS]) }),
  z.object({ kind: z.literal("webhook"), name: name.default("Webhook"), url: z.string().trim().max(2000), events: events.default([...CONNECTION_EVENTS]) }),
  z.object({ kind: z.literal("feed"), name: name.optional(), list: z.enum(FEED_LISTS) }),
  z.object({ kind: z.literal("hubspot"), name: name.default("HubSpot"), token: z.string().trim().min(10).max(500).regex(/^[\x21-\x7e]+$/, "Paste the key only, without spaces") }),
]);
export const connectionPatch = z.object({ name: name.optional(), events: events.optional(), active: z.boolean().optional() });

const appUrl = () => env.APP_URL.replace(/\/+$/, "");
/** What anyone may see of a connection: never its address, token or signing key. */
export const connectionView = ({ secretEnc: _, signingEnc: __, tokenHash: ___, busyUntil: ____, ...rest }: Connection) => rest;

export async function requireConnection(userId: string, id: string): Promise<{ connection: Connection; project: Project }> {
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) throw notFound("Connection");
  const [row] = await dataDb
    .select({ connection: schema.connections, project: schema.projects })
    .from(schema.connections)
    .innerJoin(schema.projects, eq(schema.projects.id, schema.connections.projectId))
    .where(and(eq(schema.connections.id, id), eq(schema.projects.userId, userId)))
    .limit(1);
  if (!row) throw notFound("Connection");
  return row;
}

/** Adds a connection. `reveal`: what is shown once (a signing key) or can be read again (a feed's link). */
export async function createConnection(projectId: string, input: z.infer<typeof connectionInput>) {
  const values: typeof schema.connections.$inferInsert = { projectId, kind: input.kind, name: input.name ?? "", secretEnc: "" };
  const reveal: { signingKey?: string; link?: string } = {};
  if (input.kind === "slack" || input.kind === "webhook") {
    const url = webhookUrl(input.url);
    if (input.kind === "slack" && !(url.host === "hooks.slack.com" && /^\/(services|workflows|triggers)\/\S+/.test(url.pathname))) throw badRequest("A Slack address starts with https://hooks.slack.com/services/");
    Object.assign(values, { secretEnc: encrypt(url.href), hint: url.host, events: input.events });
    if (input.kind === "webhook") {
      reveal.signingKey = `whsec_${randomBytes(32).toString("base64url")}`;
      values.signingEnc = encrypt(reveal.signingKey);
    }
  } else if (input.kind === "feed") {
    const token = randomBytes(32).toString("base64url");
    Object.assign(values, { name: input.name ?? (input.list === "leads" ? "Leads" : "Creators"), secretEnc: encrypt(token), tokenHash: sha256(token), list: input.list });
    reveal.link = feedLink(token);
  } else {
    Object.assign(values, { secretEnc: encrypt(input.token), hint: `…${input.token.slice(-4)}` });
  }
  const [connection] = await dataDb.transaction(async (tx) => {
    // Locked, so two made together cannot pass the limits.
    await tx.select({ id: schema.projects.id }).from(schema.projects).where(eq(schema.projects.id, projectId)).for("update");
    const existing = await tx.select({ kind: schema.connections.kind }).from(schema.connections).where(eq(schema.connections.projectId, projectId));
    if (existing.length >= MAX_PER_PROJECT) throw new AppError(409, "limit_reached", `A project can have ${MAX_PER_PROJECT} connections. Delete one to add another.`);
    if (input.kind === "hubspot" && existing.some((one) => one.kind === "hubspot")) throw new AppError(409, "already_exists", "HubSpot is already connected. Remove it to use another key.");
    return tx.insert(schema.connections).values(values).returning();
  });
  return { ...connectionView(connection!), ...reveal };
}

const feedLink = (token: string) => `${appUrl()}/api/feeds/${token}`;
export const linkOf = (connection: Connection) => {
  if (connection.kind !== "feed") throw notFound("Link");
  return feedLink(decrypt(connection.secretEnc));
};

// ── News ────────────────────────────────────────────────────────────────────

export type NewsItem = { title: string; url: string | null; detail: string };
export type News = { event: ConnectionEvent | "test"; project: { id: string; name: string }; title: string; count: number; items: NewsItem[]; link: string };

const clip = (text: string, max: number) => {
  const flat = text.replace(/[\s\p{Cc}\p{Cf}]+/gu, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
};
/** Strangers' words in Slack: escaped, so they cannot ping a channel or dress up a link. */
const plain = (text: string, max = 200) => clip(text, max).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
/** Inside <url|label>, a pipe or bracket in the address would end it early. */
const slackUrl = (url: string) => url.replaceAll("|", "%7C").replaceAll("<", "%3C").replaceAll(">", "%3E").replaceAll("&", "&amp;");

export function slackBody(news: News): string {
  const lines = [`*${plain(news.title)}* in ${plain(news.project.name, 120)}`];
  for (const item of news.items) lines.push(`• ${item.url && /^https?:\/\//i.test(item.url) ? `<${slackUrl(item.url)}|${plain(item.title, 150)}>` : plain(item.title, 150)}${item.detail ? `  ${plain(item.detail, 120)}` : ""}`);
  // A finished lead search lists the search, not the businesses it counts.
  if (news.event !== "lead_search" && news.count > news.items.length && news.items.length) lines.push(`and ${news.count - news.items.length} more`);
  lines.push(`<${slackUrl(news.link)}|Open in OpenReach>`);
  return JSON.stringify({ text: lines.join("\n"), unfurl_links: false, unfurl_media: false });
}

/** Tells a project's channels. Never throws: the run it reports on is done and must stay done. */
export async function tell(projectId: string, event: ConnectionEvent, gather: (project: Project) => Promise<Omit<News, "event" | "project"> | null>): Promise<void> {
  try {
    const wanted = await dataDb
      .select({ id: schema.connections.id, project: schema.projects })
      .from(schema.connections)
      .innerJoin(schema.projects, eq(schema.projects.id, schema.connections.projectId))
      .where(and(eq(schema.connections.projectId, projectId), eq(schema.connections.active, true), inArray(schema.connections.kind, ["slack", "webhook"]), sql`${event} = any(${schema.connections.events})`));
    const project = wanted[0]?.project;
    if (!project) return;
    const found = await gather(project);
    if (!found) return;
    const news: News = { event, project: { id: project.id, name: project.name }, ...found };
    for (const { id } of wanted) await enqueue("connection.send", { connectionId: id, news }, project.userId);
  } catch (error) {
    console.error(`Could not tell a project's channels about ${event}:`, safeError(error));
  }
}

export const tellMentions = (monitor: { id: string; projectId: string; kind: "brand" | "topic" }, since: Date) => {
  const topic = monitor.kind === "topic";
  return tell(monitor.projectId, topic ? "conversations" : "mentions", async (project) => {
    const m = schema.mentions;
    const where = and(eq(m.monitorId, monitor.id), eq(m.relevant, true), eq(m.status, "new"), gte(m.createdAt, since));
    const [[total], top] = await Promise.all([dataDb.select({ n: count() }).from(m).where(where), dataDb.select().from(m).where(where).orderBy(desc(m.intent), desc(m.createdAt)).limit(ITEMS)]);
    const n = total?.n ?? 0;
    if (!n) return null;
    return { title: `${n} new ${topic ? "conversation" : "mention"}${n === 1 ? "" : "s"}`, count: n, items: top.map((row) => ({ title: clip(row.title, 300), url: row.url, detail: clip(row.community ?? row.sourceId, 120) })), link: `${appUrl()}/p/${project.id}/${topic ? "conversations" : "mentions"}` };
  });
};

export const tellReviews = (watch: { id: string; projectId: string; name: string }, since: Date) =>
  tell(watch.projectId, "reviews", async (project) => {
    const r = schema.placeReviews;
    const where = and(eq(r.watchId, watch.id), eq(r.status, "new"), gte(r.createdAt, since));
    const [[total], top] = await Promise.all([dataDb.select({ n: count() }).from(r).where(where), dataDb.select().from(r).where(where).orderBy(desc(r.createdAt)).limit(ITEMS)]);
    const n = total?.n ?? 0;
    if (!n) return null;
    return { title: `${n} new review${n === 1 ? "" : "s"} of ${clip(watch.name, 80)}`, count: n, items: top.map((row) => ({ title: clip(row.text, 300) || "Stars only, no text", url: row.url, detail: row.rating == null ? "" : `${row.rating} of 5 stars` })), link: `${appUrl()}/p/${project.id}/reviews` };
  });

export const tellLeadSearch = (search: { id: string; projectId: string; name: string }, found: number, matched: number) =>
  tell(search.projectId, "lead_search", async (project) => ({ title: `Lead search finished: ${matched} of ${found} businesses fit`, count: matched, items: [{ title: clip(search.name, 200), url: null, detail: "" }], link: `${appUrl()}/p/${project.id}/leads?tab=searches` }));

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * One delivery with up to three tries. `problem` says what went wrong and is kept; `answer` is what the other server
 * said, for the signed-in user's test only: servers often repeat the address, which is a secret.
 */
export async function deliver(connection: Connection, news: News, waits = [2000, 10_000]): Promise<{ problem: string | null; answer?: string }> {
  const url = decrypt(connection.secretEnc);
  const id = randomBytes(12).toString("hex");
  const sentAt = new Date().toISOString();
  const body = connection.kind === "slack" ? slackBody(news) : JSON.stringify({ id, sentAt, ...news });
  const headers: Record<string, string> = {};
  if (connection.signingEnc) {
    const at = Math.floor(Date.now() / 1000);
    headers["x-openreach-signature"] = `t=${at},v1=${createHmac("sha256", decrypt(connection.signingEnc)).update(`${at}.${body}`).digest("hex")}`;
  }
  let problem = "No answer";
  let answer: string | undefined;
  for (let attempt = 0; ; attempt += 1) {
    let reply: Reply | null = null;
    try {
      reply = await postJson(url, body, { headers });
    } catch (error) {
      problem = error instanceof AppError ? error.message : `Could not be reached: ${clip((error as Error).message, 150)}`;
    }
    if (reply && reply.status >= 200 && reply.status < 300) return { problem: null };
    if (reply) {
      problem = `Answered ${reply.status}`;
      answer = clip(reply.text, 100) || undefined;
    }
    // A refusal will not change by asking again.
    if (reply && reply.status < 500 && reply.status !== 429) return { problem, answer };
    const wait = waits[attempt];
    if (wait === undefined) return { problem, answer };
    await sleep(Math.min(30_000, Math.max(wait, (reply?.retryAfter ?? 0) * 1000)));
  }
}

export async function recordDelivery(id: string, problem: string | null) {
  await dataDb
    .update(schema.connections)
    .set(
      problem === null
        ? { lastOkAt: new Date(), lastError: null, failures: 0 }
        : { lastError: problem, failures: sql`${schema.connections.failures} + 1`, active: sql`${schema.connections.active} and ${schema.connections.failures} + 1 < ${GIVE_UP_AFTER}` },
    )
    .where(eq(schema.connections.id, id));
}

export async function sendNews(connectionId: string, news: News) {
  const [connection] = await dataDb.select().from(schema.connections).where(and(eq(schema.connections.id, connectionId), eq(schema.connections.active, true))).limit(1);
  if (connection) await recordDelivery(connection.id, (await deliver(connection, news)).problem);
}

export const testNews = (project: Project): News => ({
  event: "test",
  project: { id: project.id, name: project.name },
  title: "OpenReach is connected",
  count: 1,
  items: [{ title: "News from this project will look like this", url: null, detail: "" }],
  link: `${appUrl()}/p/${project.id}`,
});

// ── Live CSV links ──────────────────────────────────────────────────────────

const FEED_ROWS = 5000;

/** One CSV cell. Text a spreadsheet would run as a formula gets a leading apostrophe: names and bios are strangers' words. */
export function cell(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  const text = String(value).replace(/\0/g, "");
  // Also after a semicolon or tab, which some spreadsheets split on.
  const safe = (/^\s*[=+\-@＝＋－＠]|^[\t\r]/.test(text) ? `'${text}` : text).replace(/([;\t]\s*)(?=[=+\-@＝＋－＠])/g, "$1'");
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

const csv = (header: string[], rows: unknown[][]) => [header, ...rows].map((row) => row.map(cell).join(",")).join("\r\n");

type Csv = { name: string; body: string };
const FEED_CACHE_MS = 60_000;
const feeds = new Map<string, { at: number; csv: Promise<Csv> }>();

/** The list behind a feed's token. Made at most once a minute: anyone with the link can ask as often as they like. */
export async function feedCsv(token: string): Promise<Csv> {
  const [row] = /^[A-Za-z0-9_-]{43}$/.test(token) ? await dataDb.select().from(schema.connections).where(and(eq(schema.connections.tokenHash, sha256(token)), eq(schema.connections.active, true))).limit(1) : [];
  if (!row) throw notFound("List");
  const made = feeds.get(row.id);
  if (made && Date.now() - made.at < FEED_CACHE_MS) return made.csv;
  for (const [id, old] of feeds) if (feeds.size >= 20 || Date.now() - old.at >= FEED_CACHE_MS) feeds.delete(id);
  const csv = makeFeed(row);
  feeds.set(row.id, { at: Date.now(), csv });
  csv.catch(() => feeds.delete(row.id));
  void dataDb.update(schema.connections).set({ lastOkAt: new Date() }).where(eq(schema.connections.id, row.id)).catch(() => {});
  return csv;
}

async function makeFeed(row: Connection): Promise<Csv> {
  if (row.list === "creators") {
    const c = schema.creators;
    const rows = await dataDb.select().from(c).where(eq(c.projectId, row.projectId)).orderBy(desc(c.createdAt), desc(c.id)).limit(FEED_ROWS);
    return {
      name: "creators",
      body: csv(
        ["name", "platform", "handle", "url", "followers", "average_views", "engagement_rate", "emails", "status", "next_contact", "last_contacted", "notes", "tags", "added"],
        rows.map(({ data: d, ...r }) => [d.name, d.platform, d.handle, d.url, d.followers, d.avgViews, d.engagementRate, d.emails?.join("; "), r.status, r.nextContactOn, r.lastContactedOn, r.notes, r.tags.join("; "), r.createdAt.toISOString().slice(0, 10)]),
      ),
    };
  }
  const l = schema.leads;
  const rows = await dataDb.select().from(l).where(eq(l.projectId, row.projectId)).orderBy(desc(l.createdAt), desc(l.id)).limit(FEED_ROWS);
  return {
    name: "leads",
    body: csv(
      ["name", "category", "address", "phone", "website", "has_own_website", "emails", "rating", "reviews", "google_maps", "status", "score", "reasons", "next_contact", "last_contacted", "notes", "tags", "added"],
      rows.map((r) => [r.name, r.category, r.address, r.phone, r.website, hasOwnWebsite(r.data), r.emails.join("; "), r.rating, r.reviews, r.data.mapsUrl, r.status, r.score, leadReasons(r.data, r.checks).map((reason) => reason.text).join("; "), r.nextContactOn, r.lastContactedOn, r.notes, r.tags.join("; "), r.createdAt.toISOString().slice(0, 10)]),
    ),
  };
}
