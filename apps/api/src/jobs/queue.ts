import type { FastifyBaseLogger } from "fastify";
import { PgBoss } from "pg-boss";
import { env } from "../env";
import { safeError } from "../lib/log";
import type { News } from "../services/connections";

export type JobMap = {
  "leads.run": { searchId: string };
  "leads.check": { runId: string };
  "monitor.run": { runId: string };
  "reviews.check": { watchId: string; claim: string };
  "summary.send": { userId: string };
  "connection.send": { connectionId: string; news: News };
  "scheduler.tick": Record<string, never>;
  "scheduler.daily": Record<string, never>;
  "maintenance.cleanup": Record<string, never>;
};

type Handler<K extends keyof JobMap> = (data: JobMap[K], log: FastifyBaseLogger) => Promise<void>;

const handlers: { [K in keyof JobMap]?: { handler: Handler<K>; concurrency: number } } = {};

export function defineJob<K extends keyof JobMap>(name: K, concurrency: number, handler: Handler<K>) {
  handlers[name] = { handler, concurrency } as never;
}

/** Of each kind of job, how many one user's may run at a time, so there is always room for someone else's. */
const MAX_JOBS_PER_USER = 2;

let boss: PgBoss | null = null;

function getBoss(): PgBoss {
  boss ??= new PgBoss({ connectionString: env.DATABASE_URL, schema: "pgboss" });
  return boss;
}

let started: Promise<void> | null = null;

async function ensureStarted() {
  started ??= (async () => {
    const b = getBoss();
    b.on("error", (error) => console.error("pg-boss error", error));
    await b.start();
    for (const name of Object.keys(QUEUES)) await b.createQueue(name);
  })();
  await started;
}

const QUEUES: Record<keyof JobMap, true> = {
  "leads.run": true,
  "leads.check": true,
  "monitor.run": true,
  "reviews.check": true,
  "summary.send": true,
  "connection.send": true,
  "scheduler.tick": true,
  "scheduler.daily": true,
  "maintenance.cleanup": true,
};

// Jobs can be enqueued by the HTTP server even when the worker runs elsewhere.
export async function enqueue<K extends keyof JobMap>(name: K, data: JobMap[K], userId?: string): Promise<void> {
  await ensureStarted();
  // Long runs manage their own state rows; a crashed job is not blindly re-run.
  await getBoss().send(name, data, { retryLimit: 0, expireInSeconds: 60 * 60 * 6, ...(userId ? { group: { id: userId } } : {}) });
}

export async function startWorker(log: FastifyBaseLogger) {
  // Importing the job modules registers their handlers.
  await import("./leads");
  await import("./lead-checks");
  await import("./monitors");
  await import("./reviews");
  await import("./summary");
  await import("./connections");
  await import("./scheduler");

  await ensureStarted();
  const b = getBoss();
  for (const [name, entry] of Object.entries(handlers)) {
    if (!entry) continue;
    await b.work(name, { localConcurrency: entry.concurrency, localGroupConcurrency: Math.min(MAX_JOBS_PER_USER, entry.concurrency) }, async (jobs) => {
      for (const job of jobs) {
        try {
          await (entry.handler as Handler<never>)(job.data as never, log);
        } catch (error) {
          log.error({ err: safeError(error), job: name }, "job failed");
          // pg-boss stores what is thrown.
          throw safeError(error);
        }
      }
    });
  }
  await b.schedule("scheduler.tick", "*/5 * * * *");
  // Reviews and summaries: due at set times of the day, looked at every five minutes too.
  await b.schedule("scheduler.daily", "*/5 * * * *");
  await b.schedule("maintenance.cleanup", "*/15 * * * *");
  log.info("worker started");
}

export async function stopWorker() {
  if (boss) await boss.stop({ graceful: true, timeout: 20_000 }).catch(() => {});
}
