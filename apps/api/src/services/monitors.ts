import { DEFAULT_CONVERSATION_SOURCES, DEFAULT_MENTION_SOURCES, type Mention, RUNS_PER_MONTH, SOURCE_IDS } from "@openreach/shared";
import { and, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { dataDb, schema } from "../db";
import type { MonitorKind } from "../db/data-schema";
import { notFound, runInProgress } from "../lib/errors";
import { affordableForAi, AI_MIN_USD, aiBatches, type AiVerdict, aiScore, planSearches, runSearches, type SearchRequest, moreToRead } from "../lib/mention-search";
import { firstRunAt } from "../lib/pool";
import { errorMessage, getYep, isFatalForRun } from "../lib/yep";
import { tellMentions } from "./connections";

type Monitor = typeof schema.monitors.$inferSelect;

const monitorFields = z.object({
  kind: z.enum(["brand", "topic"]),
  name: z.string().trim().min(1).max(120).optional(),
  terms: z.array(z.string().trim().min(2).max(120)).min(1).max(5),
  excludes: z.array(z.string().trim().min(2).max(60)).max(20),
  competitors: z.array(z.string().trim().min(2).max(60)).max(5),
  sources: z.array(z.enum(SOURCE_IDS as [string, ...string[]])).min(1).max(SOURCE_IDS.length).optional(),
  depth: z.union([z.literal(10), z.literal(20)]),
  aiScoring: z.boolean(),
  schedule: z.enum(["manual", "daily", "weekly", "monthly"]),
  active: z.boolean(),
});

export const monitorInput = monitorFields.extend({
  excludes: monitorFields.shape.excludes.default([]),
  competitors: monitorFields.shape.competitors.default([]),
  depth: monitorFields.shape.depth.default(10),
  aiScoring: monitorFields.shape.aiScoring.default(false),
  schedule: monitorFields.shape.schedule.default("weekly"),
  active: monitorFields.shape.active.default(true),
});

/** Changes to a monitor. Without defaults: they would fill in, and so reset, every setting left out. */
export const monitorPatch = monitorFields.omit({ kind: true }).partial();

export type MonitorInput = z.infer<typeof monitorInput>;

/** How far back the first run looks; later runs look from the previous run, with a few days' overlap for Google's indexing delay. */
const FIRST_LOOKBACK_DAYS: Record<MonitorKind, number> = { brand: 30, topic: 90 };
const OVERLAP_DAYS = 3;

export const defaultSources = (kind: MonitorKind) => (kind === "brand" ? DEFAULT_MENTION_SOURCES : DEFAULT_CONVERSATION_SOURCES);

type Searchable = Pick<Monitor, "kind" | "terms" | "excludes" | "competitors" | "sources" | "depth" | "lastRunAt" | "searchedUntil">;

/** When a source was last searched in full; undefined for one never searched. */
function searchedUntil(monitor: Pick<Monitor, "lastRunAt" | "searchedUntil">, source: string): string | undefined {
  return monitor.searchedUntil ? monitor.searchedUntil[source] : monitor.lastRunAt?.toISOString();
}

export function searchRequest(monitor: Searchable, now = new Date()): SearchRequest {
  const first = new Date(now.getTime() - FIRST_LOOKBACK_DAYS[monitor.kind] * 86_400_000);
  const since = (source: string) => {
    const until = searchedUntil(monitor, source);
    return until ? new Date(Date.parse(until) - OVERLAP_DAYS * 86_400_000) : first;
  };
  return {
    mode: monitor.kind,
    terms: monitor.terms,
    excludes: monitor.excludes,
    competitors: monitor.competitors,
    sources: monitor.sources,
    depth: monitor.depth,
    phrasings: 3,
    since: first,
    sinceBySource: Object.fromEntries(monitor.sources.map((source) => [source, since(source)])),
  };
}

/** Price of one run and of a month on the schedule. AI scoring is token-priced, so it adds a minimum and no maximum. */
export function estimateMonitor(monitor: Searchable & Pick<Monitor, "aiScoring" | "schedule">) {
  const plan = planSearches(searchRequest(monitor));
  const run = { min: plan.usd + (monitor.aiScoring ? AI_MIN_USD : 0), max: monitor.aiScoring ? null : plan.usdMax };
  const perMonth = RUNS_PER_MONTH[monitor.schedule];
  const round = (n: number) => Math.round(n * 100) / 100;
  return {
    searches: plan.searches.length,
    googleSearches: plan.serpSearches,
    directSearches: plan.directSearches,
    freeSearches: plan.apiSearches,
    run: { min: round(run.min), max: run.max == null ? null : round(run.max) },
    month: { min: round(run.min * perMonth), max: run.max == null ? null : round(run.max * perMonth) },
  };
}

export async function requireMonitor(userId: string, monitorId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(monitorId)) throw notFound("Monitor");
  const [row] = await dataDb
    .select({ monitor: schema.monitors, project: schema.projects })
    .from(schema.monitors)
    .innerJoin(schema.projects, eq(schema.projects.id, schema.monitors.projectId))
    .where(and(eq(schema.monitors.id, monitorId), eq(schema.projects.userId, userId)))
    .limit(1);
  if (!row) throw notFound("Monitor");
  return row;
}

export async function createMonitor(projectId: string, input: MonitorInput) {
  const [row] = await dataDb
    .insert(schema.monitors)
    .values({
      projectId,
      kind: input.kind,
      name: input.name || input.terms.join(", "),
      terms: input.terms,
      excludes: input.excludes,
      competitors: input.competitors,
      sources: input.sources ?? defaultSources(input.kind),
      depth: input.depth,
      aiScoring: input.aiScoring,
      schedule: input.schedule,
      active: input.active,
      nextRunAt: input.active ? firstRunAt(input.schedule) : null,
    })
    .returning();
  return row!;
}

export async function startMonitorRun(monitor: Monitor, userId: string, trigger: "manual" | "schedule", maxCostUsd?: number) {
  const plan = planSearches(searchRequest(monitor));
  const [run] = await dataDb
    .insert(schema.monitorRuns)
    .values({ monitorId: monitor.id, projectId: monitor.projectId, userId, trigger, maxCostUsd: maxCostUsd ?? null, searchesTotal: plan.searches.length })
    // A unique index allows one active run per monitor, so two started together cannot both pay.
    .onConflictDoNothing()
    .returning();
  if (!run) throw runInProgress("This monitor is already running.");
  return run;
}

export async function failMonitorRun(runId: string, message: string) {
  await dataDb
    .update(schema.monitorRuns)
    .set({ status: "failed", error: message, finishedAt: new Date() })
    .where(and(eq(schema.monitorRuns.id, runId), inArray(schema.monitorRuns.status, ["queued", "running"])));
}

/**
 * One monitor run: every source search for the terms since the last run, then (optionally) the AI
 * pass on pages not scored before, then new pages added to the feed. Pages seen again keep their
 * status and get fresh reply counts. A run that is cancelled or stops early keeps what it paid for,
 * and only sources searched in full move on to a later start next time.
 */
export async function processMonitorRun(runId: string) {
  const [run] = await dataDb.select().from(schema.monitorRuns).where(eq(schema.monitorRuns.id, runId)).limit(1);
  if (!run || run.status !== "queued") return;
  const [claimed] = await dataDb
    .update(schema.monitorRuns)
    .set({ status: "running", startedAt: new Date(), heartbeatAt: new Date() })
    .where(and(eq(schema.monitorRuns.id, runId), eq(schema.monitorRuns.status, "queued")))
    .returning({ id: schema.monitorRuns.id });
  if (!claimed) return;
  const [row] = await dataDb
    .select({ monitor: schema.monitors, project: schema.projects })
    .from(schema.monitors)
    .innerJoin(schema.projects, eq(schema.projects.id, schema.monitors.projectId))
    .where(eq(schema.monitors.id, run.monitorId))
    .limit(1);
  if (!row) return failMonitorRun(runId, "The monitor no longer exists");
  const { monitor, project } = row;

  let yep: Awaited<ReturnType<typeof getYep>>;
  try {
    yep = await getYep({ userId: run.userId, projectId: project.id, feature: monitor.kind === "brand" ? "mentions" : "conversations" });
  } catch (error) {
    return failMonitorRun(runId, errorMessage(error));
  }

  const startedAt = new Date();
  const request = { ...searchRequest(monitor, startedAt), market: { locationCode: project.locationCode, language: project.language } };
  let cancelled = false;
  let lastCheck = 0;
  let costUsd = 0;
  const warnings: string[] = [];
  try {
    const outcome = await runSearches(yep, planSearches(request), request, {
      isFatal: isFatalForRun,
      userId: run.userId,
      maxCostUsd: run.maxCostUsd == null ? undefined : run.maxCostUsd - (monitor.aiScoring ? AI_MIN_USD : 0),
      shouldStop: () => cancelled,
      onProgress: async (done) => {
        // Progress and the cancel check, every few searches rather than after each one.
        if (done - lastCheck < 3 && done !== run.searchesTotal) return;
        lastCheck = done;
        const [current] = await dataDb
          .update(schema.monitorRuns)
          .set({ searchesDone: done, heartbeatAt: new Date() })
          .where(eq(schema.monitorRuns.id, runId))
          .returning({ status: schema.monitorRuns.status });
        if (current?.status !== "running") cancelled = true;
      },
    });
    costUsd += outcome.costUsd;
    warnings.push(...outcome.warnings);
    const found = outcome.mentions;
    const stopped = outcome.fatal ? errorMessage(outcome.fatal) : outcome.failed > 0 && outcome.failed === outcome.searchesDone ? `Every search failed. ${outcome.warnings[0] ?? ""}`.trim() : null;

    const known = found.length
      ? new Set(
          (
            await dataDb
              .select({ url: schema.mentions.url })
              .from(schema.mentions)
              .where(and(eq(schema.mentions.monitorId, monitor.id), inArray(schema.mentions.url, found.map((m) => m.url))))
          ).map((m) => m.url),
        )
      : new Set<string>();
    const fresh = found.filter((m) => !known.has(m.url));
    if (outcome.more.length) warnings.push(moreToRead(outcome.more));
    const verdicts = new Map<string, AiVerdict>();
    const unscored = new Set<string>();
    if (monitor.aiScoring) {
      // Pages an earlier run found but could not score are scored along with the new ones.
      const earlier = (await dataDb.select().from(schema.mentions).where(and(eq(schema.mentions.monitorId, monitor.id), eq(schema.mentions.aiPending, true))).limit(500)).map(
        (m): Mention => ({ ...m, publishedAt: m.publishedAt?.toISOString() ?? null, term: m.term ?? undefined }),
      );
      const waiting = [...fresh, ...earlier];
      const affordable = cancelled || stopped ? [] : waiting.slice(0, affordableForAi(waiting.length, costUsd, run.maxCostUsd));
      if (affordable.length) {
        const scoring = await aiScore(yep, affordable, { mode: monitor.kind, terms: monitor.terms, product: project.description });
        costUsd += scoring.costUsd;
        if (scoring.failed) warnings.push(`${scoring.failed} of ${aiBatches(affordable.length)} AI scoring batches failed; the next run tries those results again.${scoring.hint}`);
        for (const [url, verdict] of scoring.verdicts) verdicts.set(url, verdict);
      }
      if (!cancelled && !stopped && affordable.length < waiting.length) warnings.push(`AI scoring covered ${affordable.length} of ${waiting.length} results to stay under the spending limit; the next run scores the rest.`);
      for (const m of waiting) if (!verdicts.has(m.url)) unscored.add(m.url);
      for (const m of earlier) {
        const verdict = verdicts.get(m.url);
        if (!verdict) continue;
        await dataDb
          .update(schema.mentions)
          .set({ aiPending: false, relevant: verdict.relevant, aiNote: verdict.note ?? null, intent: verdict.intent ?? m.intent, sentiment: verdict.sentiment ?? m.sentiment, updatedAt: new Date() })
          .where(and(eq(schema.mentions.monitorId, monitor.id), eq(schema.mentions.url, m.url)));
      }
    }

    let added = 0;
    let kept = 0;
    for (let i = 0; i < found.length; i += 200) {
      const batch = found.slice(i, i + 200);
      const rows = await dataDb
        .insert(schema.mentions)
        .values(
          batch.map((m) => ({
            monitorId: monitor.id,
            projectId: project.id,
            url: m.url,
            sourceId: m.sourceId,
            title: m.title.slice(0, 500),
            snippet: m.snippet.slice(0, 2000),
            community: m.community,
            author: m.author,
            publishedAt: m.publishedAt ? new Date(m.publishedAt) : null,
            comments: m.comments,
            score: m.score,
            intent: verdicts.get(m.url)?.intent ?? m.intent,
            sentiment: verdicts.get(m.url)?.sentiment ?? m.sentiment,
            signals: m.signals,
            aiNote: verdicts.get(m.url)?.note ?? null,
            relevant: verdicts.get(m.url)?.relevant ?? true,
            aiPending: unscored.has(m.url),
            term: m.term ?? null,
            firstRunId: runId,
          })),
        )
        .onConflictDoUpdate({
          target: [schema.mentions.monitorId, schema.mentions.url],
          set: {
            comments: sql`coalesce(excluded.comments, ${schema.mentions.comments})`,
            score: sql`coalesce(excluded.score, ${schema.mentions.score})`,
            updatedAt: new Date(),
          },
        })
        .returning({ firstRunId: schema.mentions.firstRunId, relevant: schema.mentions.relevant });
      kept += rows.filter((r) => r.relevant).length;
      added += rows.filter((r) => r.relevant && r.firstRunId === runId).length;
    }

    // Sources that failed, or were skipped by a cancel, keep their old time: the next run looks back over the same period.
    // Words added while it ran were not searched for, so then every source starts over.
    const [now] = await dataDb.select({ terms: schema.monitors.terms, competitors: schema.monitors.competitors }).from(schema.monitors).where(eq(schema.monitors.id, monitor.id));
    const sameWords = now && now.terms.every((t) => monitor.terms.includes(t)) && now.competitors.every((c) => monitor.competitors.includes(c));
    const until: Record<string, string> = {};
    for (const source of sameWords ? monitor.sources : []) {
      const time = outcome.completeSources.includes(source) ? startedAt.toISOString() : searchedUntil(monitor, source);
      if (time) until[source] = time;
    }
    await dataDb
      .update(schema.monitors)
      .set({ searchedUntil: until, ...(cancelled || stopped ? {} : { lastRunAt: startedAt }) })
      .where(eq(schema.monitors.id, monitor.id));
    const [ended] = await dataDb
      .update(schema.monitorRuns)
      .set({ status: cancelled ? "cancelled" : stopped ? "failed" : "completed", error: cancelled ? null : stopped, found: kept, added, costUsd: Math.round(costUsd * 100) / 100, warnings: warnings.slice(0, 20), finishedAt: new Date() })
      .where(and(eq(schema.monitorRuns.id, runId), inArray(schema.monitorRuns.status, ["running", "cancelled"])))
      .returning({ status: schema.monitorRuns.status });
    if (ended?.status === "completed" && added) await tellMentions(monitor, startedAt);
  } catch (error) {
    await dataDb
      .update(schema.monitorRuns)
      .set({ costUsd: Math.round(costUsd * 100) / 100, warnings: warnings.slice(0, 20) })
      .where(eq(schema.monitorRuns.id, runId));
    // Leaves a run the user cancelled as cancelled.
    await failMonitorRun(runId, errorMessage(error));
  }
}
