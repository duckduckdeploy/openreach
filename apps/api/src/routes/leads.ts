import { hasOwnWebsite, type Lead, NOT_OWN_SITE, PIPELINE } from "@openreach/shared";
import { and, arrayContains, asc, desc, eq, ilike, inArray, or, sql, type SQL } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { dataDb, schema } from "../db";
import { dispatch } from "../jobs/dispatch";
import { clipped, optionalFlag, optionalList, optionalNumber, optionalText, textList } from "../lib/clip";
import { EDIT, requireProject, requireUser, VIEW } from "../lib/context";
import { day } from "../lib/dates";
import { conflict, notFound, parse, uuidParam } from "../lib/errors";
import { dedupeLeads, EMAIL_USD, emailMethod, findLeadEmails } from "../lib/leads";
import { assertRoom, ceilingOf } from "../lib/limits";
import { mapLimit } from "../lib/pool";
import { textArray } from "../lib/sql";
import { getYep } from "../lib/yep";
import { estimateLeadSearch, failLeadSearch, leadColumns, leadSearchInput, leadUpsertSet, requireLeadSearch, rescore, startLeadSearch } from "../services/lead-search";
import { cancelLeadCheck, failLeadCheck, latestLeadCheck, leadCheckInput, leadCheckView, planLeadCheck, requireLeadCheck, startLeadCheck, withReasons } from "../services/lead-checks";
import { assertWithinCeiling } from "../services/run-lookup";

const status = z.enum(PIPELINE);
const tags = z.array(z.string().trim().min(1).max(40)).max(20);
const ids = z.array(z.string().uuid()).min(1).max(1000);

/** A Lead as the app or an agent sends it. Only these fields are stored. */
const leadInput = z.object({
  placeId: z.string().trim().min(1).max(300),
  name: z.string().trim().min(1).max(300),
  category: z.string().max(200).nullable().default(null),
  types: textList(50, 100),
  address: z.string().max(500).nullable().default(null),
  phone: z.string().max(60).nullable().default(null),
  website: z.string().max(2000).nullable().default(null),
  domain: z.string().max(253).nullable().default(null),
  rating: z.number().min(0).max(5).nullable().default(null),
  reviews: z.number().int().min(0).nullable().default(null),
  priceLevel: optionalText(40),
  status: optionalText(40),
  openNow: optionalFlag,
  hours: textList(14, 200),
  latitude: optionalNumber,
  longitude: optionalNumber,
  mapsUrl: optionalText(2000),
  topReview: optionalText(2000),
  query: clipped(300).optional().catch(undefined),
  emails: optionalList(20, 254),
}) as unknown as z.ZodType<Lead>;

const SORTS = {
  added: schema.leads.createdAt,
  name: schema.leads.name,
  rating: schema.leads.rating,
  reviews: schema.leads.reviews,
  score: schema.leads.score,
} as const;

export async function leadRoutes(app: FastifyInstance) {
  // ── The lead list ─────────────────────────────────────────────────────────
  app.get<{ Params: { projectId: string }; Querystring: Record<string, string | undefined> }>("/projects/:projectId/leads", VIEW, async (request) => {
    const user = await requireUser(request);
    const project = await requireProject(user.id, request.params.projectId);
    const q = parse(
      z.object({
        status: status.optional(),
        tag: z.string().max(40).optional(),
        q: z.string().trim().max(120).optional(),
        website: z.enum(["yes", "no"]).optional(),
        searchId: z.string().uuid().optional(),
        sort: z.enum(Object.keys(SORTS) as [keyof typeof SORTS]).default("added"),
        order: z.enum(["asc", "desc"]).default("desc"),
        limit: z.coerce.number().int().min(1).max(1000).default(500),
        offset: z.coerce.number().int().min(0).default(0),
      }),
      request.query,
    );
    const where: SQL[] = [eq(schema.leads.projectId, project.id)];
    if (q.status) where.push(eq(schema.leads.status, q.status));
    if (q.tag) where.push(arrayContains(schema.leads.tags, [q.tag]));
    // Every match of a search, also places an earlier search had already saved.
    if (q.searchId) {
      const search = await requireLeadSearch(user.id, q.searchId);
      if (search.projectId !== project.id) throw notFound("Lead search");
      const matched = dataDb.select({ id: schema.leadSearchPlaces.placeId }).from(schema.leadSearchPlaces).where(and(eq(schema.leadSearchPlaces.searchId, q.searchId), eq(schema.leadSearchPlaces.matched, true)));
      where.push(or(eq(schema.leads.searchId, q.searchId), inArray(schema.leads.placeId, matched)) as SQL);
    }
    // The same test as hasOwnWebsite: a Facebook page or Linktree doesn't count as a website.
    const ownSite = sql`(coalesce(${schema.leads.domain}, '') <> '' and ${schema.leads.domain} !~ ${NOT_OWN_SITE.source})`;
    if (q.website === "no") where.push(sql`not ${ownSite}`);
    if (q.website === "yes") where.push(ownSite);
    if (q.q) where.push(or(ilike(schema.leads.name, `%${q.q}%`), ilike(schema.leads.category, `%${q.q}%`), ilike(schema.leads.address, `%${q.q}%`), ilike(schema.leads.notes, `%${q.q}%`)) as SQL);
    const column = SORTS[q.sort];
    const [rows, [total]] = await Promise.all([
      dataDb
        .select()
        .from(schema.leads)
        .where(and(...where))
        .orderBy(q.order === "asc" ? asc(column) : sql`${column} desc nulls last`, desc(schema.leads.createdAt), desc(schema.leads.id))
        .limit(q.limit)
        .offset(q.offset),
      dataDb.select({ n: sql<number>`count(*)::int` }).from(schema.leads).where(and(...where)),
    ]);
    return { ok: true, data: { total: total?.n ?? 0, leads: rows.map(withReasons) } };
  });

  app.post<{ Params: { projectId: string } }>("/projects/:projectId/leads", EDIT, async (request, reply) => {
    const user = await requireUser(request);
    const project = await requireProject(user.id, request.params.projectId);
    const input = parse(z.object({ leads: z.array(leadInput).min(1).max(1000), status: status.optional(), tags: tags.default([]) }), request.body);
    await assertRoom(user.id, "leads", input.leads.length, user.member && project.id);
    const rows = await dataDb
      .insert(schema.leads)
      .values(dedupeLeads(input.leads).map((lead) => ({ ...leadColumns(lead), projectId: project.id, status: input.status ?? "new", tags: input.tags, emails: lead.emails ?? [] })))
      .onConflictDoUpdate({
        target: [schema.leads.projectId, schema.leads.placeId],
        set: {
          ...leadUpsertSet,
          tags: sql`(select array(select distinct unnest(${schema.leads.tags} || excluded.tags)))`,
          emails: sql`(select array(select distinct unnest(${schema.leads.emails} || excluded.emails)))`,
          // A given status moves a lead on from "new"; it never undoes outreach already tracked.
          ...(input.status ? { status: sql`case when ${schema.leads.status} = 'new' then excluded.status else ${schema.leads.status} end` } : {}),
        },
      })
      .returning({ id: schema.leads.id });
    await rescore(rows.map((row) => row.id));
    return reply.status(201).send({ ok: true, data: { saved: rows.length } });
  });

  app.get<{ Params: { projectId: string; leadId: string } }>("/projects/:projectId/leads/:leadId", VIEW, async (request) => {
    const user = await requireUser(request);
    const project = await requireProject(user.id, request.params.projectId);
    const [row] = await dataDb.select().from(schema.leads).where(and(eq(schema.leads.id, uuidParam(request.params.leadId, "Lead")), eq(schema.leads.projectId, project.id))).limit(1);
    if (!row) throw notFound("Lead");
    return { ok: true, data: withReasons(row) };
  });

  app.patch<{ Params: { projectId: string; leadId: string } }>("/projects/:projectId/leads/:leadId", EDIT, async (request) => {
    const user = await requireUser(request);
    const project = await requireProject(user.id, request.params.projectId);
    const id = uuidParam(request.params.leadId, "Lead");
    const input = parse(z.object({ status: status.optional(), notes: z.string().max(5000).optional(), tags: tags.optional(), emails: z.array(z.string().email()).max(20).optional(), nextContactOn: day.nullable().optional() }), request.body);
    const [row] = await dataDb
      .update(schema.leads)
      .set({ ...input, updatedAt: new Date() })
      .where(and(eq(schema.leads.id, id), eq(schema.leads.projectId, project.id)))
      .returning();
    if (!row) throw notFound("Lead");
    return { ok: true, data: withReasons(row) };
  });

  app.post<{ Params: { projectId: string } }>("/projects/:projectId/leads/bulk", EDIT, async (request) => {
    const user = await requireUser(request);
    const project = await requireProject(user.id, request.params.projectId);
    const input = parse(z.object({ ids, status: status.optional(), nextContactOn: day.nullable().optional(), addTags: tags.default([]), removeTags: tags.default([]) }), request.body);
    const rows = await dataDb
      .update(schema.leads)
      .set({
        status: input.status,
        nextContactOn: input.nextContactOn,
        tags: sql`(select array(select distinct t from unnest(${schema.leads.tags} || ${textArray(input.addTags)}) t where not (t = any(${textArray(input.removeTags)}))))`,
        updatedAt: new Date(),
      })
      .where(and(eq(schema.leads.projectId, project.id), inArray(schema.leads.id, input.ids)))
      .returning({ id: schema.leads.id });
    return { ok: true, data: { updated: rows.length } };
  });

  app.post<{ Params: { projectId: string } }>("/projects/:projectId/leads/delete", EDIT, async (request) => {
    const user = await requireUser(request);
    const project = await requireProject(user.id, request.params.projectId);
    const input = parse(z.object({ ids }), request.body);
    const rows = await dataDb.delete(schema.leads).where(and(eq(schema.leads.projectId, project.id), inArray(schema.leads.id, input.ids))).returning({ id: schema.leads.id });
    return { ok: true, data: { deleted: rows.length } };
  });

  /** Finds emails for saved leads with a website and stores them on the lead. Paid; ?dryRun=1 for the price. */
  app.post<{ Params: { projectId: string }; Querystring: { dryRun?: string; maxCostUsd?: string } }>("/projects/:projectId/leads/emails", EDIT, async (request) => {
    const user = await requireUser(request);
    const project = await requireProject(user.id, request.params.projectId);
    const input = parse(z.object({ ids: z.array(z.string().uuid()).min(1).max(100), method: emailMethod, again: z.boolean().default(false) }), request.body);
    // Leads that already have an email are left out, unless asked for again: each one checked is paid.
    const rows = (await dataDb.select().from(schema.leads).where(and(eq(schema.leads.projectId, project.id), inArray(schema.leads.id, input.ids)))).filter((row) => hasOwnWebsite(row) && (input.again || !row.emails.length));
    const estimate = { min: 0, max: Math.round(rows.length * EMAIL_USD * 100) / 100 };
    if (request.query.dryRun === "1") return { ok: true, data: { estimate, leads: rows.length, dryRun: true } };
    assertWithinCeiling(estimate, ceilingOf(request.query.maxCostUsd));
    const yep = await getYep({ userId: user.id, projectId: project.id, feature: "leads" });
    let costUsd = 0;
    let found = 0;
    const failed: string[] = [];
    await mapLimit(rows, 4, async (row) => {
      try {
        const res = await findLeadEmails(yep, row.data);
        costUsd += res.costUsd;
        if (!res.emails.length) return;
        found += 1;
        await dataDb
          .update(schema.leads)
          .set({ emails: sql`(select array(select distinct unnest(${schema.leads.emails} || ${textArray(res.emails)})))`, updatedAt: new Date() })
          .where(eq(schema.leads.id, row.id));
      } catch (error) {
        failed.push(`${row.name}: ${(error as Error).message}`);
      }
    });
    return { ok: true, data: { checked: rows.length, withEmails: found, failed, costUsd: Math.round(costUsd * 100) / 100 } };
  });

  /** Starts a check of saved leads in the background (202). ?dryRun=1 returns its price only. */
  app.post<{ Params: { projectId: string }; Querystring: { dryRun?: string; maxCostUsd?: string } }>("/projects/:projectId/lead-checks", EDIT, async (request, reply) => {
    const user = await requireUser(request);
    const project = await requireProject(user.id, request.params.projectId);
    const input = parse(leadCheckInput, request.body);
    const plan = await planLeadCheck(project.id, input);
    if (request.query.dryRun === "1") return { ok: true, data: { estimate: plan.estimate, leads: plan.leads.length, dryRun: true } };
    assertWithinCeiling(plan.estimate, ceilingOf(request.query.maxCostUsd));
    if (!plan.leads.length) throw conflict("Nothing to check: these leads were checked in the last 30 days, or have no website or reviews to read.");
    await getYep({ userId: user.id, projectId: project.id, feature: "leads" });
    const run = await startLeadCheck(user.id, project.id, input, plan.leads, plan.estimate.max);
    await dispatch("leads.check", { runId: run.id }, user.id, (message) => failLeadCheck(run.id, message));
    return reply.status(202).send({ ok: true, data: { ...leadCheckView(run), estimate: plan.estimate } });
  });

  /** The project's latest check, or null. */
  app.get<{ Params: { projectId: string } }>("/projects/:projectId/lead-checks/latest", VIEW, async (request) => {
    const user = await requireUser(request);
    const project = await requireProject(user.id, request.params.projectId);
    const run = await latestLeadCheck(project.id);
    return { ok: true, data: run && leadCheckView(run) };
  });

  app.get<{ Params: { runId: string } }>("/lead-checks/:runId", VIEW, async (request) => {
    const user = await requireUser(request);
    const run = await requireLeadCheck(user.id, request.params.runId);
    return { ok: true, data: leadCheckView(run) };
  });

  app.post<{ Params: { runId: string } }>("/lead-checks/:runId/cancel", EDIT, async (request) => {
    const user = await requireUser(request);
    const run = await requireLeadCheck(user.id, request.params.runId);
    await cancelLeadCheck(run.id);
    return { ok: true, data: leadCheckView(await requireLeadCheck(user.id, run.id)) };
  });

  app.get<{ Params: { projectId: string; leadId: string } }>("/projects/:projectId/leads/:leadId/screenshot", VIEW, async (request, reply) => {
    const user = await requireUser(request);
    const project = await requireProject(user.id, request.params.projectId);
    const id = uuidParam(request.params.leadId, "Lead");
    const [row] = await dataDb
      .select({ image: schema.leadScreenshots.image })
      .from(schema.leadScreenshots)
      .innerJoin(schema.leads, eq(schema.leads.id, schema.leadScreenshots.leadId))
      .where(and(eq(schema.leads.id, id), eq(schema.leads.projectId, project.id)))
      .limit(1);
    if (!row) throw notFound("Screenshot");
    return reply.header("content-type", "image/png").header("x-content-type-options", "nosniff").header("cache-control", "private, max-age=3600").send(Buffer.from(row.image));
  });

  // ── Lead searches ─────────────────────────────────────────────────────────
  app.get<{ Params: { projectId: string } }>("/projects/:projectId/lead-searches", VIEW, async (request) => {
    const user = await requireUser(request);
    const project = await requireProject(user.id, request.params.projectId);
    const rows = await dataDb.select().from(schema.leadSearches).where(eq(schema.leadSearches.projectId, project.id)).orderBy(desc(schema.leadSearches.createdAt)).limit(100);
    return { ok: true, data: rows };
  });

  /** Starts a lead search in the background (202). ?dryRun=1 returns its price and size only. */
  app.post<{ Params: { projectId: string }; Querystring: { dryRun?: string; maxCostUsd?: string } }>("/projects/:projectId/lead-searches", EDIT, async (request, reply) => {
    const user = await requireUser(request);
    const project = await requireProject(user.id, request.params.projectId);
    const input = parse(leadSearchInput, request.body);
    const estimate = estimateLeadSearch(input);
    if (request.query.dryRun === "1") return { ok: true, data: { estimate, dryRun: true } };
    assertWithinCeiling(estimate, ceilingOf(request.query.maxCostUsd));
    // Checked before queueing, so a missing key fails here and not silently in the worker.
    await getYep({ userId: user.id, projectId: project.id, feature: "leads" });
    const search = await startLeadSearch(user.id, project.id, input, Boolean(user.member));
    await dispatch("leads.run", { searchId: search.id }, user.id, (message) => failLeadSearch(search.id, message));
    return reply.status(202).send({ ok: true, data: { ...search, estimate } });
  });

  app.get<{ Params: { searchId: string }; Querystring: { matched?: string; limit?: string; offset?: string } }>("/lead-searches/:searchId", VIEW, async (request) => {
    const user = await requireUser(request);
    const search = await requireLeadSearch(user.id, request.params.searchId);
    const q = parse(z.object({ matched: z.enum(["all", "yes", "no"]).default("all"), limit: z.coerce.number().int().min(0).max(5000).default(1000), offset: z.coerce.number().int().min(0).default(0) }), request.query);
    const where: SQL[] = [eq(schema.leadSearchPlaces.searchId, search.id)];
    if (q.matched !== "all") where.push(eq(schema.leadSearchPlaces.matched, q.matched === "yes"));
    const places = q.limit
      ? await dataDb.select().from(schema.leadSearchPlaces).where(and(...where)).orderBy(asc(schema.leadSearchPlaces.createdAt), asc(schema.leadSearchPlaces.placeId)).limit(q.limit).offset(q.offset)
      : [];
    return { ok: true, data: { ...search, places: places.map((place) => ({ ...place.data, matched: place.matched })) } };
  });

  app.post<{ Params: { searchId: string } }>("/lead-searches/:searchId/cancel", EDIT, async (request) => {
    const user = await requireUser(request);
    const search = await requireLeadSearch(user.id, request.params.searchId);
    const [row] = await dataDb
      .update(schema.leadSearches)
      .set({ status: "cancelled", finishedAt: new Date() })
      .where(and(eq(schema.leadSearches.id, search.id), inArray(schema.leadSearches.status, ["queued", "running"])))
      .returning();
    return { ok: true, data: row ?? search };
  });

  app.delete<{ Params: { searchId: string } }>("/lead-searches/:searchId", EDIT, async (request) => {
    const user = await requireUser(request);
    const search = await requireLeadSearch(user.id, request.params.searchId);
    if (search.status === "queued" || search.status === "running") throw conflict("Cancel the search before deleting it.");
    // Saved leads stay in the list; only the search and its raw results go.
    await dataDb.delete(schema.leadSearches).where(eq(schema.leadSearches.id, search.id));
    return { ok: true };
  });
}
