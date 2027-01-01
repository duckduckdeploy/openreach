import { MENTION_STATUSES } from "@openreach/shared";
import { and, desc, eq, inArray, isNull, sql, type SQL } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { dataDb, schema } from "../db";
import { dispatch } from "../jobs/dispatch";
import { EDIT, requireProject, requireUser, VIEW } from "../lib/context";
import { notFound, parse, uuidParam } from "../lib/errors";
import { assertRoom, ceilingOf } from "../lib/limits";
import { AI_MIN_USD } from "../lib/mention-search";
import { firstRunAt } from "../lib/pool";
import { getYep } from "../lib/yep";
import { CHECK_ESTIMATE, claimCheck, claimed, createWatch, draftReply, failCheck, requireWatch, watchEstimate, watchInput, watchPatch, watchView } from "../services/reviews";
import { assertWithinCeiling } from "../services/run-lookup";

const DRAFT_ESTIMATE = { min: AI_MIN_USD, max: null };
type Paid = { dryRun?: string; maxCostUsd?: string };

/** Google reviews of the user's own business and of competitors. Replies are drafted here and posted by the user. */
export async function reviewRoutes(app: FastifyInstance) {
  app.get<{ Params: { projectId: string } }>("/projects/:projectId/review-watches", VIEW, async (request) => {
    const user = await requireUser(request);
    const project = await requireProject(user.id, request.params.projectId);
    const [watches, counts] = await Promise.all([
      dataDb.select().from(schema.reviewWatches).where(eq(schema.reviewWatches.projectId, project.id)).orderBy(desc(sql`${schema.reviewWatches.kind} = 'own'`), schema.reviewWatches.createdAt),
      dataDb
        .select({ watchId: schema.placeReviews.watchId, unread: sql<number>`(count(*) filter (where ${schema.placeReviews.status} = 'new'))::int`, kept: sql<number>`count(*)::int` })
        .from(schema.placeReviews)
        .where(eq(schema.placeReviews.projectId, project.id))
        .groupBy(schema.placeReviews.watchId),
    ]);
    return { ok: true, data: watches.map((watch) => {
        const counted = counts.find((row) => row.watchId === watch.id);
        return { ...watchView(watch), unread: counted?.unread ?? 0, kept: counted?.kept ?? 0 };
      }) };
  });

  /** Starts watching a business and reads its reviews a first time. ?dryRun=1 for the price, ?maxCostUsd= for a ceiling on the first check. */
  app.post<{ Params: { projectId: string }; Querystring: Paid }>("/projects/:projectId/review-watches", EDIT, async (request, reply) => {
    const user = await requireUser(request);
    const project = await requireProject(user.id, request.params.projectId);
    const input = parse(watchInput, request.body);
    if (request.query.dryRun === "1") return { ok: true, data: { estimate: watchEstimate(input.schedule), dryRun: true } };
    assertWithinCeiling(CHECK_ESTIMATE, ceilingOf(request.query.maxCostUsd));
    await assertRoom(user.id, "reviewWatches", 1, user.member && project.id);
    await getYep({ userId: user.id, projectId: project.id, feature: "reviews" });
    const watch = await createWatch(project.id, input);
    const check = await claimCheck(watch.id);
    await dispatch("reviews.check", claimed(check), user.id, (message) => failCheck(watch.id, message));
    return reply.status(201).send({ ok: true, data: watchView(check) });
  });

  app.patch<{ Params: { watchId: string } }>("/review-watches/:watchId", EDIT, async (request) => {
    const user = await requireUser(request);
    const { watch } = await requireWatch(user.id, request.params.watchId);
    const input = parse(watchPatch, request.body);
    const nextRunAt = input.schedule !== undefined && input.schedule !== watch.schedule ? firstRunAt(input.schedule) : undefined;
    const [row] = await dataDb
      .update(schema.reviewWatches)
      .set({ ...input, nextRunAt, kind: input.kind ?? watch.kind })
      .where(eq(schema.reviewWatches.id, watch.id))
      .returning();
    return { ok: true, data: watchView(row!) };
  });

  app.delete<{ Params: { watchId: string } }>("/review-watches/:watchId", EDIT, async (request) => {
    const user = await requireUser(request);
    const { watch } = await requireWatch(user.id, request.params.watchId);
    await dataDb.delete(schema.reviewWatches).where(eq(schema.reviewWatches.id, watch.id));
    return { ok: true };
  });

  /** Reads the newest reviews now, in the background (202). Paid. */
  app.post<{ Params: { watchId: string }; Querystring: Paid }>("/review-watches/:watchId/checks", EDIT, async (request, reply) => {
    const user = await requireUser(request);
    const { watch, project } = await requireWatch(user.id, request.params.watchId);
    if (request.query.dryRun === "1") return { ok: true, data: { estimate: CHECK_ESTIMATE, dryRun: true } };
    assertWithinCeiling(CHECK_ESTIMATE, ceilingOf(request.query.maxCostUsd));
    await getYep({ userId: user.id, projectId: project.id, feature: "reviews" });
    const check = await claimCheck(watch.id);
    await dispatch("reviews.check", claimed(check), user.id, (message) => failCheck(watch.id, message));
    return reply.status(202).send({ ok: true, data: { ...watchView(check), estimate: CHECK_ESTIMATE } });
  });

  app.get<{ Params: { projectId: string }; Querystring: Record<string, string | undefined> }>("/projects/:projectId/reviews", VIEW, async (request) => {
    const user = await requireUser(request);
    const project = await requireProject(user.id, request.params.projectId);
    const q = parse(
      z.object({
        watchId: z.string().uuid().optional(),
        status: z.union([z.enum(MENTION_STATUSES), z.literal("unanswered")]).optional(),
        maxRating: z.coerce.number().min(1).max(5).optional(),
        limit: z.coerce.number().int().min(1).max(500).default(50),
        offset: z.coerce.number().int().min(0).default(0),
      }),
      request.query,
    );
    const r = schema.placeReviews;
    const where: (SQL | undefined)[] = [eq(r.projectId, project.id)];
    if (q.watchId) where.push(eq(r.watchId, q.watchId));
    // The user's own business only: nobody answers a competitor's reviews.
    if (q.status === "unanswered") where.push(isNull(r.ownerAnswer), inArray(r.status, ["new", "read"]), eq(schema.reviewWatches.kind, "own"));
    else if (q.status) where.push(eq(r.status, q.status));
    if (q.maxRating) where.push(sql`${r.rating} <= ${q.maxRating}`);
    const from = () => and(...where);
    const [rows, [total]] = await Promise.all([
      dataDb
        .select({ review: r, business: schema.reviewWatches.name, kind: schema.reviewWatches.kind })
        .from(r)
        .innerJoin(schema.reviewWatches, eq(schema.reviewWatches.id, r.watchId))
        .where(from())
        .orderBy(sql`coalesce(${r.publishedAt}, ${r.createdAt}) desc`, desc(r.id))
        .limit(q.limit)
        .offset(q.offset),
      dataDb.select({ n: sql<number>`count(*)::int` }).from(r).innerJoin(schema.reviewWatches, eq(schema.reviewWatches.id, r.watchId)).where(from()),
    ]);
    return { ok: true, data: { total: total?.n ?? 0, reviews: rows.map((row) => ({ ...row.review, business: row.business, kind: row.kind })) } };
  });

  app.post<{ Params: { projectId: string } }>("/projects/:projectId/reviews/status", EDIT, async (request) => {
    const user = await requireUser(request);
    const project = await requireProject(user.id, request.params.projectId);
    const input = parse(z.object({ ids: z.array(z.string().uuid()).min(1).max(500), status: z.enum(MENTION_STATUSES) }), request.body);
    const rows = await dataDb
      .update(schema.placeReviews)
      .set({ status: input.status })
      .where(and(eq(schema.placeReviews.projectId, project.id), inArray(schema.placeReviews.id, input.ids)))
      .returning({ id: schema.placeReviews.id });
    return { ok: true, data: { updated: rows.length } };
  });

  /** Drafts a public reply to one review of the user's own business. Paid; nothing is posted. */
  app.post<{ Params: { projectId: string; reviewId: string }; Querystring: Paid }>("/projects/:projectId/reviews/:reviewId/reply", EDIT, async (request) => {
    const user = await requireUser(request);
    const project = await requireProject(user.id, request.params.projectId);
    const { instructions } = parse(z.object({ instructions: z.string().trim().max(1000).optional() }), request.body ?? {});
    const [row] = await dataDb
      .select({ review: schema.placeReviews, business: schema.reviewWatches.name })
      .from(schema.placeReviews)
      .innerJoin(schema.reviewWatches, eq(schema.reviewWatches.id, schema.placeReviews.watchId))
      .where(and(eq(schema.placeReviews.id, uuidParam(request.params.reviewId, "Review")), eq(schema.placeReviews.projectId, project.id), eq(schema.reviewWatches.kind, "own")))
      .limit(1);
    if (!row) throw notFound("Review of your own business");
    if (request.query.dryRun === "1") return { ok: true, data: { estimate: DRAFT_ESTIMATE, dryRun: true } };
    assertWithinCeiling(DRAFT_ESTIMATE, ceilingOf(request.query.maxCostUsd));
    const yep = await getYep({ userId: user.id, projectId: project.id, feature: "drafts" });
    return { ok: true, data: await draftReply(yep, row.review, row.business, project, instructions) };
  });
}
