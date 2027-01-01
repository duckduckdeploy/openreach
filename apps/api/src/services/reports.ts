import { type PipelineStatus, REPORT_SECTIONS, type ReportCount, type ReportData, type ReportFeed, type ReportPeople, type ReportSection, sourceById } from "@openreach/shared";
import { and, count, countDistinct, desc, eq, gte, isNotNull, lt, ne, type SQL, sql } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { z } from "zod";
import { dataDb, schema } from "../db";
import { day } from "../lib/dates";

type Project = typeof schema.projects.$inferSelect;
type Report = typeof schema.reports.$inferSelect;

const DAY = 86_400_000;
const MAX_DAYS = 366;

export const reportInput = z
  .object({
    title: z.string().trim().min(1).max(200).optional(),
    /** Shown above the numbers, in the user's own words. */
    note: z.string().trim().max(3000).default(""),
    from: day,
    to: day,
    sections: z.array(z.enum(REPORT_SECTIONS)).min(1).max(REPORT_SECTIONS.length).default([...REPORT_SECTIONS]),
  })
  .refine((input) => input.from <= input.to, "The report must end on or after the day it starts")
  .refine((input) => (Date.parse(input.to) - Date.parse(input.from)) / DAY < MAX_DAYS, "A report can cover up to a year");

type Period = { start: Date; end: Date; before: Date };
/** Whole days, UTC, and as many days before them to compare with. */
const periodOf = (from: string, to: string): Period => {
  const start = new Date(`${from}T00:00:00Z`);
  const end = new Date(Date.parse(`${to}T00:00:00Z`) + DAY);
  return { start, end, before: new Date(start.getTime() - (end.getTime() - start.getTime())) };
};

const within = (column: SQL | AnyPgColumn, { start, end }: Pick<Period, "start" | "end">) => sql`${column} >= ${start.toISOString()}::timestamptz and ${column} < ${end.toISOString()}::timestamptz`;

/** Counts rows in the period and in the one before it. */
async function counts(period: Period, run: (range: { start: Date; end: Date }) => Promise<{ n: number }[]>): Promise<ReportCount> {
  const [[now], [before]] = await Promise.all([run(period), run({ start: period.before, end: period.start })]);
  return { now: now?.n ?? 0, before: before?.n ?? 0 };
}

async function feed(projectId: string, kind: "brand" | "topic", period: Period): Promise<ReportFeed> {
  // When the page was written, as a monitor's first run also finds older ones.
  const when = sql`coalesce(${schema.mentions.publishedAt}, ${schema.mentions.createdAt})`;
  const mine = and(
    eq(schema.mentions.projectId, projectId),
    eq(schema.mentions.relevant, true),
    ne(schema.mentions.status, "ignored"),
    sql`${schema.mentions.monitorId} in (select id from monitors where kind = ${kind} and project_id = ${projectId})`,
  );
  const inPeriod = and(mine, within(when, period));
  // Two monitors can find the same page.
  const pages = countDistinct(schema.mentions.url);
  const some = (condition: SQL) => sql<number>`(count(distinct ${schema.mentions.url}) filter (where ${condition}))::int`;
  const [found, [totals], places, top] = await Promise.all([
    counts(period, (range) => dataDb.select({ n: pages }).from(schema.mentions).where(and(mine, within(when, range)))),
    dataDb
      .select({ replied: some(sql`${schema.mentions.status} = 'replied'`), positive: some(sql`${schema.mentions.sentiment} = 'positive'`), negative: some(sql`${schema.mentions.sentiment} = 'negative'`) })
      .from(schema.mentions)
      .where(inPeriod),
    dataDb.select({ id: schema.mentions.sourceId, n: pages }).from(schema.mentions).where(inPeriod).groupBy(schema.mentions.sourceId).orderBy(desc(pages)).limit(6),
    dataDb
      .select({ title: schema.mentions.title, url: schema.mentions.url, sourceId: schema.mentions.sourceId, community: schema.mentions.community, on: sql<string>`to_char(${when} at time zone 'UTC', 'YYYY-MM-DD')` })
      .from(schema.mentions)
      .where(inPeriod)
      .orderBy(desc(kind === "topic" ? schema.mentions.intent : sql`coalesce(${schema.mentions.comments}, 0) + coalesce(${schema.mentions.score}, 0)`), desc(when))
      .limit(20),
  ]);
  const seen = new Set<string>();
  return {
    found,
    replied: totals?.replied ?? 0,
    positive: totals?.positive ?? 0,
    negative: totals?.negative ?? 0,
    places: places.map((place) => ({ name: sourceById.get(place.id)?.name ?? place.id, count: place.n })),
    top: top
      .filter((item) => !seen.has(item.url) && seen.add(item.url))
      .slice(0, 8)
      .map((item) => ({ title: item.title, url: item.url, place: item.community || (sourceById.get(item.sourceId)?.name ?? item.sourceId), on: item.on })),
  };
}

async function people(projectId: string, table: typeof schema.leads | typeof schema.creators, period: Period): Promise<ReportPeople> {
  const person = table === schema.leads ? schema.contacts.leadId : schema.contacts.creatorId;
  const dayOf = (date: Date) => date.toISOString().slice(0, 10);
  const [added, contacted, stages] = await Promise.all([
    counts(period, (range) => dataDb.select({ n: count() }).from(table).where(and(eq(table.projectId, projectId), within(table.createdAt, range)))),
    counts(period, (range) =>
      dataDb
        .select({ n: countDistinct(person) })
        .from(schema.contacts)
        .where(and(eq(schema.contacts.projectId, projectId), isNotNull(person), gte(schema.contacts.contactedOn, dayOf(range.start)), lt(schema.contacts.contactedOn, dayOf(range.end)))),
    ),
    dataDb.select({ status: table.status, n: count() }).from(table).where(eq(table.projectId, projectId)).groupBy(table.status),
  ]);
  return { added, contacted, stages: Object.fromEntries(stages.map((stage) => [stage.status as PipelineStatus, stage.n])) };
}

async function reviews(projectId: string, period: Period): Promise<NonNullable<ReportData["reviews"]>> {
  const watches = await dataDb.select().from(schema.reviewWatches).where(eq(schema.reviewWatches.projectId, projectId)).orderBy(schema.reviewWatches.createdAt);
  const rows = await Promise.all(
    watches.map(async (watch) => {
      const inPeriod = and(eq(schema.placeReviews.watchId, watch.id), within(sql`${schema.placeReviews.publishedAt}`, period));
      const [[total], latest] = await Promise.all([
        dataDb
          .select({ added: count(), average: sql<number | null>`round(avg(${schema.placeReviews.rating})::numeric, 1)::float8`, answered: count(schema.placeReviews.ownerAnswer) })
          .from(schema.placeReviews)
          .where(inPeriod),
        watch.kind === "own"
          ? dataDb
              .select({ rating: schema.placeReviews.rating, text: schema.placeReviews.text, on: sql<string>`to_char(${schema.placeReviews.publishedAt} at time zone 'UTC', 'YYYY-MM-DD')` })
              .from(schema.placeReviews)
              .where(and(inPeriod, ne(schema.placeReviews.text, "")))
              .orderBy(desc(schema.placeReviews.publishedAt))
              .limit(4)
          : [],
      ]);
      return { kind: watch.kind, name: watch.name, rating: watch.rating, total: watch.totalReviews, added: total?.added ?? 0, average: total?.average ?? null, answered: total?.answered ?? 0, latest: latest.map((review) => ({ ...review, text: review.text.slice(0, 400) })) };
    }),
  );
  return {
    own: rows.filter((row) => row.kind === "own").map(({ kind: _, ...row }) => row),
    competitors: rows.filter((row) => row.kind === "competitor").map(({ name, rating, total, added, average }) => ({ name, rating, total, added, average })),
  };
}

/** Reads everything the report says from what the project already has. Spends nothing. */
export async function buildReport(project: Project, from: string, to: string, sections: ReportSection[]): Promise<ReportData> {
  const period = periodOf(from, to);
  const wants = (section: ReportSection) => sections.includes(section);
  const [mentions, conversations, reviewData, leads, creators, top] = await Promise.all([
    wants("mentions") ? feed(project.id, "brand", period) : undefined,
    wants("conversations") ? feed(project.id, "topic", period) : undefined,
    wants("reviews") ? reviews(project.id, period) : undefined,
    wants("leads") ? people(project.id, schema.leads, period) : undefined,
    wants("creators") ? people(project.id, schema.creators, period) : undefined,
    wants("creators")
      ? dataDb
          .select({ name: schema.creators.name, handle: schema.creators.handle, platform: schema.creators.platform, url: schema.creators.url, followers: schema.creators.followers })
          .from(schema.creators)
          .where(and(eq(schema.creators.projectId, project.id), within(schema.creators.createdAt, period), ne(schema.creators.status, "lost")))
          .orderBy(sql`${schema.creators.followers} desc nulls last`)
          .limit(8)
      : [],
  ]);
  return {
    project: project.name,
    mentions,
    conversations,
    reviews: reviewData && (reviewData.own.length || reviewData.competitors.length) ? reviewData : undefined,
    leads,
    creators: creators && { ...creators, top: top.map(({ name, handle, ...rest }) => ({ name: name || handle, ...rest })) },
  };
}

export async function brandOf(userId: string) {
  const [row] = await dataDb
    .select({ name: schema.reportBrands.name, credit: schema.reportBrands.credit, hasLogo: sql<boolean>`${schema.reportBrands.logo} is not null` })
    .from(schema.reportBrands)
    .where(eq(schema.reportBrands.userId, userId))
    .limit(1);
  return row ?? { name: null, credit: true, hasLogo: false };
}

/** A report as its reader gets it: nothing that leads to the account or the project. */
export const publicReport = async (report: Report) => ({ title: report.title, note: report.note, from: report.fromDay, to: report.toDay, createdAt: report.createdAt, data: report.data, brand: await brandOf(report.userId) });

const TYPES: [type: string, test: (bytes: Buffer) => boolean][] = [
  ["image/png", (bytes) => bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))],
  ["image/jpeg", (bytes) => bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))],
  ["image/webp", (bytes) => bytes.toString("latin1", 0, 4) === "RIFF" && bytes.toString("latin1", 8, 12) === "WEBP"],
];
/** What an uploaded picture really is, by its first bytes. SVG is refused, as it can carry scripts. */
export const imageType = (bytes: Buffer): string | null => TYPES.find(([, test]) => test(bytes))?.[0] ?? null;
