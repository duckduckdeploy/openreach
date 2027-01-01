import { CHECK_PARTS, countryByIso, type Lead, leadReasons, leadScore, type LeadCheck } from "@openreach/shared";
import { isYepApiError } from "@openreach/yepapi";
import { and, asc, count, desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { dataDb, schema } from "../db";
import { notFound, runInProgress } from "../lib/errors";
import { pendingSteps, priceOf, runStep, STEP_USD } from "../lib/lead-checks";
import { mapLimit } from "../lib/pool";
import { textArray } from "../lib/sql";
import { storable } from "../lib/text";
import { errorMessage, getYep, isFatalForRun } from "../lib/yep";

type LeadRow = typeof schema.leads.$inferSelect;

export const leadCheckInput = z.object({
  ids: z.array(z.string().uuid()).min(1).max(100),
  parts: z
    .array(z.enum(CHECK_PARTS))
    .min(1)
    .max(CHECK_PARTS.length)
    .default(["website", "screenshot"]),
  again: z.boolean().default(false),
});
export type LeadCheckInput = z.infer<typeof leadCheckInput>;

/** Pictures kept for one account. The oldest make room. */
const MAX_SCREENSHOTS = 500;

/** A lead as the API returns it: with the reasons to contact it, worked out from what is known now. */
export function withReasons<T extends Pick<LeadRow, "data" | "checks" | "emails">>(row: T) {
  const reasons = leadReasons(row.data, row.checks);
  return { ...row, reasons, score: leadScore(reasons) };
}

/** The leads of a request that have something left to check, and the price of it. */
export async function planLeadCheck(projectId: string, input: LeadCheckInput) {
  const rows = await dataDb.select().from(schema.leads).where(and(eq(schema.leads.projectId, projectId), inArray(schema.leads.id, input.ids)));
  const planned = rows.map((row) => ({ row, steps: pendingSteps(row, row.checks, input.parts, input.again) })).filter((entry) => entry.steps.length);
  return { leads: planned.map((entry) => entry.row.id), estimate: priceOf(planned.flatMap((entry) => entry.steps)) };
}

export async function startLeadCheck(userId: string, projectId: string, input: LeadCheckInput, leadIds: string[], maxCostUsd: number) {
  const [run] = await dataDb
    .insert(schema.leadChecks)
    .values({ projectId, userId, leadIds, parts: input.parts, again: input.again, maxCostUsd })
    .onConflictDoNothing()
    .returning();
  if (!run) throw runInProgress("A check is already running in this project. Wait for it to finish or cancel it.");
  return run;
}

export async function requireLeadCheck(userId: string, runId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(runId)) throw notFound("Lead check");
  const [row] = await dataDb
    .select({ run: schema.leadChecks })
    .from(schema.leadChecks)
    .innerJoin(schema.projects, eq(schema.projects.id, schema.leadChecks.projectId))
    .where(and(eq(schema.leadChecks.id, runId), eq(schema.projects.userId, userId)))
    .limit(1);
  if (!row) throw notFound("Lead check");
  return row.run;
}

/** A run as the API returns it. */
export const leadCheckView = (run: typeof schema.leadChecks.$inferSelect) => ({ ...run, total: run.leadIds.length, costUsd: Math.round(run.costUsd * 100) / 100 });

export const latestLeadCheck = async (projectId: string) =>
  (await dataDb.select().from(schema.leadChecks).where(eq(schema.leadChecks.projectId, projectId)).orderBy(desc(schema.leadChecks.createdAt)).limit(1))[0] ?? null;

const active = (runId: string) => and(eq(schema.leadChecks.id, runId), inArray(schema.leadChecks.status, ["queued", "running"]));

export async function failLeadCheck(runId: string, message: string) {
  await dataDb.update(schema.leadChecks).set({ status: "failed", error: message, finishedAt: new Date() }).where(active(runId));
}

/**
 * A check that has started is asked to stop, and ends once the calls already paid for are stored.
 * Until then it keeps the project's place, so a new check cannot buy the same things again.
 */
export async function cancelLeadCheck(runId: string) {
  await dataDb
    .update(schema.leadChecks)
    .set({
      stopping: true,
      status: sql`case when ${schema.leadChecks.status} = 'queued' then 'cancelled' else ${schema.leadChecks.status} end`,
      finishedAt: sql`case when ${schema.leadChecks.status} = 'queued' then now() else ${schema.leadChecks.finishedAt} end`,
    })
    .where(active(runId));
}

async function keepScreenshot(userId: string, leadId: string, image: Buffer) {
  const row = { userId, image, createdAt: new Date() };
  await dataDb.insert(schema.leadScreenshots).values({ leadId, ...row }).onConflictDoUpdate({ target: schema.leadScreenshots.leadId, set: row });
}

/** Keeps the account under its limit with this project's oldest pictures, never another's. */
async function dropOldScreenshots(userId: string, projectId: string) {
  const [kept] = await dataDb.select({ n: count() }).from(schema.leadScreenshots).where(eq(schema.leadScreenshots.userId, userId));
  const excess = (kept?.n ?? 0) - MAX_SCREENSHOTS;
  if (excess <= 0) return;
  const old = dataDb
    .select({ id: schema.leadScreenshots.leadId })
    .from(schema.leadScreenshots)
    .innerJoin(schema.leads, eq(schema.leads.id, schema.leadScreenshots.leadId))
    .where(eq(schema.leads.projectId, projectId))
    .orderBy(asc(schema.leadScreenshots.createdAt))
    .limit(excess);
  const gone = await dataDb.delete(schema.leadScreenshots).where(inArray(schema.leadScreenshots.leadId, old)).returning({ id: schema.leadScreenshots.leadId });
  // Without its picture the lead counts as not photographed, so a new one can be asked for.
  for (let i = 0; i < gone.length; i += 500) {
    await dataDb.update(schema.leads).set({ checks: sql`${schema.leads.checks} - 'screenshot'` }).where(inArray(schema.leads.id, gone.slice(i, i + 500).map((row) => row.id)));
  }
}

/** Runs a check, a few leads at a time. Each lead is stored as it finishes, so a stopped run keeps what it paid for. */
export async function processLeadCheck(runId: string) {
  const [run] = await dataDb
    .update(schema.leadChecks)
    .set({ status: "running", startedAt: new Date(), heartbeatAt: new Date() })
    .where(and(eq(schema.leadChecks.id, runId), eq(schema.leadChecks.status, "queued")))
    .returning();
  if (!run) return;
  const [project] = await dataDb.select().from(schema.projects).where(eq(schema.projects.id, run.projectId)).limit(1);
  if (!project) return;
  let yep: Awaited<ReturnType<typeof getYep>>;
  try {
    yep = await getYep({ userId: run.userId, projectId: run.projectId, feature: "leads" });
  } catch (error) {
    return failLeadCheck(runId, errorMessage(error));
  }
  const market = { adsLocation: countryByIso(project.country)?.[1] ?? 2840 };

  let fatal: string | null = null;
  let stopped = false;
  let committed = 0;
  let kept = 0;
  let unsaved = 0;
  const warnings: string[] = [];
  const warn = (message: string) => {
    if (warnings.length < 20) warnings.push(message);
  };

  await mapLimit(run.leadIds, 3, async (leadId) => {
    if (fatal || stopped) return;
    try {
      const [current] = await dataDb.select({ status: schema.leadChecks.status, stopping: schema.leadChecks.stopping }).from(schema.leadChecks).where(eq(schema.leadChecks.id, runId));
      if (current?.status !== "running" || current.stopping) {
        stopped = true;
        return;
      }
      const [row] = await dataDb.select().from(schema.leads).where(and(eq(schema.leads.id, leadId), eq(schema.leads.projectId, run.projectId))).limit(1);
      const steps = row ? pendingSteps(row, row.checks, run.parts, run.again) : [];
      const price = priceOf(steps).max;
      let costUsd = 0;
      if (row && committed + price > run.maxCostUsd + 1e-9) {
        // The lead changed since the price was shown, e.g. it gained a website.
        warn(`${row.name}: left out to stay within the price shown`);
      } else if (row && steps.length) {
        committed += price;
        const found: LeadCheck = {};
        const emails: string[] = [];
        let image: Buffer | undefined;
        const lead: Lead = { ...row.data, domain: row.domain, website: row.website, phone: row.phone, placeId: row.placeId };
        await Promise.all(
          steps.map(async (step) => {
            try {
              const result = await runStep(yep, step, lead, market);
              costUsd += result.costUsd;
              Object.assign(found, result.checks);
              emails.push(...(result.emails ?? []));
              image ??= result.image;
              if (result.warning) warn(`${row.name}: ${result.warning}`);
            } catch (error) {
              // These may have been charged, and count so in the monthly spend.
              if (isYepApiError(error) && (error.code === "TIMEOUT" || error.code === "INVALID_RESPONSE")) costUsd += STEP_USD[step].max;
              if (isFatalForRun(error)) fatal = errorMessage(error);
              else warn(`${row.name}: ${errorMessage(error)}`);
            }
          }),
        );
        if (Object.keys(found).length) {
          try {
            // Merged into what is there now, unless the lead has another website by now: this is about the old one.
            const [saved] = await dataDb
              .update(schema.leads)
              .set({
                checks: sql`${schema.leads.checks} || ${JSON.stringify(storable(found))}::jsonb`,
                emails: sql`(select array(select distinct unnest(${schema.leads.emails} || ${textArray(emails)})))`,
                updatedAt: new Date(),
              })
              .where(and(eq(schema.leads.id, leadId), sql`${schema.leads.domain} is not distinct from ${row.domain}`))
              .returning({ data: schema.leads.data, checks: schema.leads.checks });
            if (saved) {
              kept += 1;
              await dataDb.update(schema.leads).set({ score: leadScore(leadReasons(saved.data, saved.checks)) }).where(eq(schema.leads.id, leadId));
              if (image) await keepScreenshot(run.userId, leadId, image);
            } else warn(`${row.name}: its website changed during the check, so the result was not kept`);
          } catch (error) {
            // One lead's trouble is not the run's. A second one means storing does not work: stop paying.
            unsaved += 1;
            warn(`${row.name}: the result could not be saved`);
            if (unsaved > 1) fatal = `Results could not be saved: ${errorMessage(error)}`;
          }
        }
      }
      await dataDb
        .update(schema.leadChecks)
        .set({ done: sql`${schema.leadChecks.done} + 1`, costUsd: sql`${schema.leadChecks.costUsd} + ${costUsd}`, warnings, heartbeatAt: new Date() })
        .where(eq(schema.leadChecks.id, runId));
    } catch (error) {
      // Storing failed: stop paying for more.
      fatal = `Results could not be saved: ${errorMessage(error)}`;
    }
  });

  await dropOldScreenshots(run.userId, run.projectId);
  const [last] = await dataDb.select({ stopping: schema.leadChecks.stopping }).from(schema.leadChecks).where(eq(schema.leadChecks.id, runId));
  stopped ||= last?.stopping ?? false;
  const nothing = kept === 0 && warnings.length > 0;
  await dataDb
    .update(schema.leadChecks)
    .set({ status: stopped ? "cancelled" : fatal || nothing ? "failed" : "completed", error: stopped ? null : fatal ?? (nothing ? `Nothing could be checked. ${warnings[0]}` : null), warnings, finishedAt: new Date() })
    .where(and(eq(schema.leadChecks.id, runId), eq(schema.leadChecks.status, "running")));
}
