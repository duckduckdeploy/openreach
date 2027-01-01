import type { SummarySchedule } from "@openreach/shared";
import { and, count, desc, eq, gt, inArray, isNotNull, lte, ne, notInArray, sql } from "drizzle-orm";
import { dataDb, db, schema } from "../db";
import { env } from "../env";
import { canSendMail, sendMail } from "../lib/mail";

const MORNING = 8;
const QUARTER = 15 * 60_000;

export function isTimeZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

/** The next 8 in the morning in a time zone: any day's, or Monday's for a weekly summary. */
export function nextMorning(schedule: SummarySchedule, zone: string, now = new Date()): Date | null {
  if (schedule === "off") return null;
  const clock = new Intl.DateTimeFormat("en-US", { timeZone: zone, weekday: "short", hour: "numeric", minute: "numeric", hourCycle: "h23" });
  // By quarter hours, as some zones are off by 30 or 45 minutes. Clocks never change around 8, so every day has one.
  for (let time = (Math.floor(now.getTime() / QUARTER) + 1) * QUARTER, last = time + 9 * 86_400_000; time < last; time += QUARTER) {
    const parts = Object.fromEntries(clock.formatToParts(time).map((part) => [part.type, part.value]));
    if (Number(parts.hour) === MORNING && Number(parts.minute) === 0 && (schedule === "daily" || parts.weekday === "Mon")) return new Date(time);
  }
  return null;
}

const dayIn = (zone: string, now: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);

/** Strangers' words on one line: no line breaks to make them look like ours. */
const line = (text: string, max = 110) => {
  const flat = text.replace(/[\s\p{Cc}\p{Cf}]+/gu, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
};
const several = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** What is new in each of the user's projects since a time, and who is due. Null when there is nothing to say. */
export async function composeSummary(userId: string, zone: string, since: Date, now = new Date()): Promise<{ subject: string; text: string } | null> {
  const projects = await dataDb.select({ id: schema.projects.id, name: schema.projects.name }).from(schema.projects).where(eq(schema.projects.userId, userId)).orderBy(schema.projects.name);
  const app = env.APP_URL.replace(/\/+$/, "");
  const blocks: string[] = [];
  const totals = { mentions: 0, conversations: 0, reviews: 0, due: 0 };
  for (const project of projects) {
    const base = `${app}/p/${project.id}`;
    const fresh = (kind: "brand" | "topic") =>
      and(eq(schema.mentions.projectId, project.id), eq(schema.mentions.relevant, true), eq(schema.mentions.status, "new"), gt(schema.mentions.createdAt, since), sql`${schema.mentions.monitorId} in (select id from monitors where kind = ${kind} and project_id = ${project.id})`);
    const feed = async (kind: "brand" | "topic") => {
      const [[total], top] = await Promise.all([
        dataDb.select({ n: count() }).from(schema.mentions).where(fresh(kind)),
        dataDb.select({ title: schema.mentions.title, url: schema.mentions.url }).from(schema.mentions).where(fresh(kind)).orderBy(desc(schema.mentions.intent), desc(schema.mentions.createdAt)).limit(3),
      ]);
      return { n: total?.n ?? 0, lines: top.map((item) => `  - ${line(item.title)}\n    ${item.url.slice(0, 500)}`) };
    };
    const newReviews = and(eq(schema.placeReviews.projectId, project.id), eq(schema.placeReviews.status, "new"), gt(schema.placeReviews.createdAt, since));
    const today = dayIn(zone, now);
    const due = (table: typeof schema.leads | typeof schema.creators) =>
      dataDb.select({ n: count() }).from(table).where(and(eq(table.projectId, project.id), lte(table.nextContactOn, today), notInArray(table.status, ["won", "lost"])));
    const [mentions, conversations, reviews, [reviewCount], [dueLeads], [dueCreators], failedRuns, failedReviews] = await Promise.all([
      feed("brand"),
      feed("topic"),
      dataDb
        .select({ name: schema.reviewWatches.name, rating: schema.placeReviews.rating, text: schema.placeReviews.text })
        .from(schema.placeReviews)
        .innerJoin(schema.reviewWatches, eq(schema.reviewWatches.id, schema.placeReviews.watchId))
        .where(newReviews)
        .orderBy(desc(sql`${schema.reviewWatches.kind} = 'own'`), desc(schema.placeReviews.createdAt))
        .limit(3),
      dataDb.select({ n: count() }).from(schema.placeReviews).where(newReviews),
      due(schema.leads),
      due(schema.creators),
      dataDb
        .selectDistinctOn([schema.monitorRuns.monitorId], { status: schema.monitorRuns.status, error: schema.monitorRuns.error, at: schema.monitorRuns.createdAt })
        .from(schema.monitorRuns)
        .where(and(eq(schema.monitorRuns.projectId, project.id), inArray(schema.monitorRuns.status, ["completed", "failed"]), gt(schema.monitorRuns.createdAt, since)))
        .orderBy(schema.monitorRuns.monitorId, desc(schema.monitorRuns.createdAt)),
      dataDb.select({ error: schema.reviewWatches.lastError }).from(schema.reviewWatches).where(and(eq(schema.reviewWatches.projectId, project.id), ne(schema.reviewWatches.schedule, "manual"), isNotNull(schema.reviewWatches.lastError), gt(schema.reviewWatches.lastFailedAt, since))),
    ]);
    const people = (dueLeads?.n ?? 0) + (dueCreators?.n ?? 0);
    const failures = [...failedRuns.filter((run) => run.status === "failed"), ...failedReviews];
    const parts: string[] = [];
    if (people) parts.push(`${several(people, "person", "people")} to contact: ${base}/follow-ups`);
    if (mentions.n) parts.push([`${several(mentions.n, "new mention")}: ${base}/mentions`, ...mentions.lines].join("\n"));
    if (conversations.n) parts.push([`${several(conversations.n, "new conversation")}: ${base}/conversations`, ...conversations.lines].join("\n"));
    if (reviewCount?.n) parts.push([`${several(reviewCount.n, "new review")}: ${base}/reviews`, ...reviews.map((review) => `  - ${line(review.name, 60)}, ${review.rating ?? "?"} of 5${review.text ? `: ${line(review.text)}` : ""}`)].join("\n"));
    if (failures.length) parts.push(`${several(failures.length, "scheduled check")} failed: ${line(failures[0]?.error ?? "unknown error", 200)}`);
    totals.mentions += mentions.n;
    totals.conversations += conversations.n;
    totals.reviews += reviewCount?.n ?? 0;
    totals.due += people;
    if (parts.length) blocks.push(`${line(project.name, 120).toUpperCase()}\n\n${parts.join("\n\n")}`);
  }
  if (!blocks.length) return null;
  const headline = [
    totals.due && `${totals.due} to contact`,
    totals.mentions && several(totals.mentions, "mention"),
    totals.conversations && several(totals.conversations, "conversation"),
    totals.reviews && several(totals.reviews, "review"),
  ].filter(Boolean);
  return {
    subject: `OpenReach: ${headline.join(", ") || "scheduled checks failed"}`,
    text: `${blocks.join("\n\n----\n\n")}\n\n----\n\nYou asked for this summary. Change how often it comes, or turn it off: ${app}/settings#summary\n`,
  };
}

/** Sends a user's summary of everything since the last one. `force`: now, whatever the schedule. */
export async function sendSummary(userId: string, { force = false, now = new Date() } = {}): Promise<"sent" | "nothing_new" | "off"> {
  const [row] = await db
    .select({ email: schema.user.email, verified: schema.user.emailVerified, settings: schema.userSettings })
    .from(schema.user)
    .leftJoin(schema.userSettings, eq(schema.userSettings.userId, schema.user.id))
    .where(eq(schema.user.id, userId))
    .limit(1);
  if (!row?.verified || !canSendMail() || ((row.settings?.summary ?? "off") === "off" && !force)) return "off";
  const { summary = "off", summaryZone = "UTC", summarySentAt = null } = row.settings ?? {};
  const period = new Date(now.getTime() - (summary === "daily" ? 1 : 7) * 86_400_000);
  // After a pause, or a first one asked for by hand, a period's worth is enough.
  const since = summarySentAt && !force ? summarySentAt : period;
  const mail = await composeSummary(userId, summaryZone, since, now);
  if (mail) await sendMail({ to: row.email, ...mail, kind: "summary" });
  // A failed email throws before this, so the next summary covers the same time again.
  if (!force) await db.update(schema.userSettings).set({ summarySentAt: now }).where(eq(schema.userSettings.userId, userId));
  return mail ? "sent" : "nothing_new";
}

/** Users whose summary is due, each moved on to their next one in the same step, so it goes out once. */
export async function claimDueSummaries(now = new Date()): Promise<string[]> {
  if (!canSendMail()) return [];
  const due = await db.select().from(schema.userSettings).where(and(inArray(schema.userSettings.summary, ["daily", "weekly"]), lte(schema.userSettings.summaryNextAt, now))).limit(500);
  const claimed: string[] = [];
  for (const row of due) {
    const [mine] = await db
      .update(schema.userSettings)
      .set({ summaryNextAt: nextMorning(row.summary, row.summaryZone, now) })
      .where(and(eq(schema.userSettings.userId, row.userId), lte(schema.userSettings.summaryNextAt, now)))
      .returning({ userId: schema.userSettings.userId });
    if (mine) claimed.push(mine.userId);
  }
  return claimed;
}
