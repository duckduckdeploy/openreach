import { and, asc, eq, inArray, isNotNull, lt, lte, ne, or, sql } from "drizzle-orm";
import { dataDb, db, schema } from "../db";
import { nextRunAfter } from "../lib/pool";
import { AppError, isRunInProgress } from "../lib/errors";
import { cleanupOAuth } from "../services/oauth";
import { failMonitorRun, startMonitorRun } from "../services/monitors";
import { claimCheck, claimed, failCheck, releaseLostChecks } from "../services/reviews";
import { claimDueSummaries } from "../services/summary";
import { dispatch } from "./dispatch";
import { defineJob, enqueue } from "./queue";

// How soon a schedule is retried when its monitor already has a run going, or the queue could not take the run.
const RETRY_MS = 15 * 60_000;

const retrySoon = (error: unknown) => isRunInProgress(error) || (error instanceof AppError && error.code === "queue_unavailable");

// Runs every five minutes. Claims due monitors by moving next_run_at forward in the same
// statement that selects them, so two workers never start the same run. next_run_at advances
// from its own previous value in whole periods, so a late tick does not shift the schedule.
// Manual runs leave the schedule alone.
defineJob("scheduler.tick", 1, async (_data, log) => {
  const now = new Date();
  const due = await dataDb
    .select({ monitor: schema.monitors, project: schema.projects })
    .from(schema.monitors)
    .innerJoin(schema.projects, eq(schema.projects.id, schema.monitors.projectId))
    .where(and(eq(schema.monitors.active, true), isNotNull(schema.monitors.nextRunAt), lte(schema.monitors.nextRunAt, now), ne(schema.monitors.schedule, "manual")))
    // Whoever has waited longest goes first.
    .orderBy(asc(schema.monitors.nextRunAt))
    .limit(500);
  // Without a key a run can only fail, so it is recorded as failed here and never takes a worker.
  const owners = [...new Set(due.map(({ project }) => project.userId))];
  const ready = new Set(
    owners.length
      ? (await db.select({ id: schema.userSettings.userId }).from(schema.userSettings).where(and(inArray(schema.userSettings.userId, owners), isNotNull(schema.userSettings.yepapiKeyEnc)))).map((row) => row.id)
      : [],
  );
  for (const { monitor, project } of due) {
    const claimed = await dataDb
      .update(schema.monitors)
      // A monthly schedule's day is the day it was set up.
      .set({ nextRunAt: nextRunAfter(monitor.schedule, monitor.nextRunAt ?? now, now, monitor.createdAt.getUTCDate()) })
      .where(and(eq(schema.monitors.id, monitor.id), lte(schema.monitors.nextRunAt, now)))
      .returning({ id: schema.monitors.id });
    if (!claimed.length) continue;
    try {
      const run = await startMonitorRun(monitor, project.userId, "schedule");
      if (!ready.has(project.userId)) {
        await failMonitorRun(run.id, "Add your HybridAPI key in Settings before running this.");
        continue;
      }
      await dispatch("monitor.run", { runId: run.id }, project.userId, (message) => failMonitorRun(run.id, message));
    } catch (error) {
      // A run already in progress (often a manual one) or a queue outage: try again shortly
      // rather than skipping a whole period.
      if (retrySoon(error)) {
        await dataDb.update(schema.monitors).set({ nextRunAt: new Date(now.getTime() + RETRY_MS) }).where(eq(schema.monitors.id, monitor.id));
      }
      log.info({ monitorId: monitor.id, reason: (error as Error).message }, "scheduled monitor run not started");
    }
  }
});

/** Watched businesses whose reviews are due, claimed the same way as monitors. */
async function startDueReviewChecks(now: Date) {
  const due = await dataDb
    .select({ watch: schema.reviewWatches, userId: schema.projects.userId })
    .from(schema.reviewWatches)
    .innerJoin(schema.projects, eq(schema.projects.id, schema.reviewWatches.projectId))
    .where(and(lte(schema.reviewWatches.nextRunAt, now), ne(schema.reviewWatches.schedule, "manual")))
    .orderBy(asc(schema.reviewWatches.nextRunAt))
    .limit(500);
  for (const { watch, userId } of due) {
    const due = await dataDb
      .update(schema.reviewWatches)
      .set({ nextRunAt: nextRunAfter(watch.schedule, watch.nextRunAt ?? now, now, watch.createdAt.getUTCDate()) })
      .where(and(eq(schema.reviewWatches.id, watch.id), lte(schema.reviewWatches.nextRunAt, now)))
      .returning({ id: schema.reviewWatches.id });
    if (!due.length) continue;
    try {
      const check = await claimCheck(watch.id);
      await dispatch("reviews.check", claimed(check), userId, (message) => failCheck(watch.id, message));
    } catch (error) {
      // One under way already reads the same reviews; only a queue outage is worth another try.
      if (!isRunInProgress(error) && retrySoon(error)) await dataDb.update(schema.reviewWatches).set({ nextRunAt: new Date(now.getTime() + RETRY_MS) }).where(eq(schema.reviewWatches.id, watch.id));
    }
  }
}

// Each on its own, so trouble with one never holds up the others.
defineJob("scheduler.daily", 1, async (_data, log) => {
  const now = new Date();
  await startDueReviewChecks(now).catch((error: unknown) => log.error({ reason: (error as Error).message }, "review checks not started"));
  for (const userId of await claimDueSummaries(now)) {
    await enqueue("summary.send", { userId }, userId).catch((error: unknown) => log.error({ reason: (error as Error).message }, "summary not queued"));
  }
});

/**
 * Every 15 minutes: drop expired cache rows and fail runs a crashed worker abandoned, so they
 * stop blocking their monitor or the user's lead-search allowance. A running run is abandoned when
 * its heartbeat (touched every few searches) has been quiet for 30 minutes; a queued one when no
 * worker has picked it up in 6 hours. Long but live runs are left alone.
 */
defineJob("maintenance.cleanup", 1, async () => {
  await dataDb.delete(schema.apiCache).where(lt(schema.apiCache.expiresAt, new Date()));
  await cleanupOAuth();
  await releaseLostChecks();
  const abandoned = { status: "failed" as const, error: "Interrupted before it finished", finishedAt: new Date() };
  for (const table of [schema.monitorRuns, schema.leadSearches, schema.leadChecks] as const) {
    await dataDb
      .update(table)
      .set(abandoned)
      .where(
        or(
          and(eq(table.status, "queued"), lt(table.createdAt, sql`now() - interval '6 hours'`)),
          and(eq(table.status, "running"), lt(sql`coalesce(${table.heartbeatAt}, ${table.createdAt})`, sql`now() - interval '30 minutes'`)),
        ),
      );
  }
});
