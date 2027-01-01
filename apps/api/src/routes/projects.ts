import { and, desc, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { countryByIso, type ProjectRole } from "@openreach/shared";
import { z } from "zod";
import { dataDb, schema } from "../db";
import { EDIT, requireProject, requireSessionUser, requireUser, VIEW } from "../lib/context";
import { toDomain } from "../lib/domain";
import { badRequest, parse } from "../lib/errors";
import { assertProjectRoom, ceilingOf, MAX_CONTEXT_BYTES } from "../lib/limits";
import { locationInfo } from "../lib/locations";
import { getYep, monthSpend } from "../lib/yep";
import { sharedProjects } from "../services/members";
import { assertWithinCeiling } from "../services/run-lookup";
import { describeWebsite, WEBSITE_ESTIMATE, websiteDomain, websiteInput } from "../services/website";

const projectInput = z.object({
  name: z.string().trim().min(1).max(120),
  domain: z.string().trim().max(253).optional().nullable(),
  description: z.string().trim().max(2000).optional().nullable(),
  // Niche and problem words, e.g. "home espresso", "crm for small business". They seed the searches.
  keywords: z.array(z.string().trim().min(1).max(120)).max(20).optional(),
  competitors: z.array(z.string().trim().min(1).max(120)).max(20).optional(),
  locationCode: z.number().int().positive().optional(),
  locationName: z.string().trim().max(200).optional(),
  country: z.string().trim().length(2).toLowerCase().optional(),
  language: z.string().trim().min(2).max(10).optional(),
  // For message drafts: who they come from, what is offered and how they sound.
  outreach: z.object({ sender: z.string().trim().max(200).optional(), offer: z.string().trim().max(1000).optional(), tone: z.string().trim().max(300).optional() }).optional(),
  firstSearches: z.lazy(() => firstSearches).nullable().optional(),
});

// What POST /projects/describe suggested, kept to show on the overview until hidden.
const firstSearches = z.object({
  creators: z.string().trim().min(1).max(120).nullable(),
  leads: z.object({ query: z.string().trim().min(1).max(120), place: z.string().trim().min(1).max(120).nullable() }).nullable(),
  conversations: z.array(z.string().trim().min(1).max(120)).max(3),
});

const contextNotes = z.record(z.string(), z.unknown()).refine((notes) => Buffer.byteLength(JSON.stringify(notes)) <= MAX_CONTEXT_BYTES, `Context notes can hold ${MAX_CONTEXT_BYTES / 1000} KB`);

/**
 * The rest of a market given only by its code or only by its country. Some endpoints take the
 * country and others the code, so a project's market must always carry both. `current`: the
 * project's country before the change; naming it again keeps a city chosen inside it.
 */
async function marketFields(input: { locationCode?: number; locationName?: string; country?: string }, current?: string) {
  if (input.locationCode == null) {
    if (!input.country || input.country === current) return {};
    const row = countryByIso(input.country);
    if (!row) throw badRequest(`Unknown country "${input.country}". Use a two-letter code, e.g. "gb" or "de".`);
    return { country: row[0], locationCode: row[1], locationName: row[2] };
  }
  if (input.country && input.locationName) return {};
  const info = await locationInfo(input.locationCode);
  return { country: input.country ?? info.country, locationName: input.locationName ?? info.name };
}

/** A project as its owner or a member sees it. */
const projectView = ({ userId: _, ...project }: typeof schema.projects.$inferSelect, role: ProjectRole = "owner") => ({ ...project, role });

export async function projectRoutes(app: FastifyInstance) {
  app.get("/projects", async (request) => {
    const user = await requireUser(request);
    const rows = await dataDb
      .select()
      .from(schema.projects)
      .where(eq(schema.projects.userId, user.id))
      .orderBy(desc(schema.projects.createdAt));
    const shared = await sharedProjects(user.id);
    return { ok: true, data: [...rows.map((row) => projectView(row)), ...shared.map(({ project, role, owner }) => ({ ...projectView(project, role), sharedBy: owner }))] };
  });

  app.post("/projects", async (request, reply) => {
    const user = await requireUser(request);
    const input = parse(projectInput, request.body);
    await assertProjectRoom(user.id);
    const [project] = await dataDb
      .insert(schema.projects)
      .values({ ...input, ...(await marketFields(input)), domain: input.domain ? toDomain(input.domain) : null, userId: user.id })
      .returning();
    return reply.status(201).send({ ok: true, data: projectView(project!) });
  });

  /** Reads a website and suggests how to fill in a project for it. Paid; saves nothing. ?dryRun=1, ?maxCostUsd=. */
  app.post<{ Querystring: { dryRun?: string; maxCostUsd?: string } }>("/projects/describe", async (request) => {
    const user = await requireUser(request);
    const domain = websiteDomain(parse(websiteInput, request.body).website);
    if (request.query.dryRun === "1") return { ok: true, data: { estimate: WEBSITE_ESTIMATE, dryRun: true } };
    assertWithinCeiling(WEBSITE_ESTIMATE, ceilingOf(request.query.maxCostUsd));
    return { ok: true, data: await describeWebsite(await getYep({ userId: user.id, feature: "projects" }), domain) };
  });

  app.get<{ Params: { projectId: string } }>("/projects/:projectId", VIEW, async (request) => {
    const user = await requireUser(request);
    return { ok: true, data: projectView(await requireProject(user.id, request.params.projectId), user.member?.role) };
  });

  app.patch<{ Params: { projectId: string } }>("/projects/:projectId", EDIT, async (request) => {
    const user = await requireUser(request);
    const project = await requireProject(user.id, request.params.projectId);
    const input = parse(
      projectInput.partial().extend({ context: contextNotes.optional() }),
      request.body,
    );
    // Re-derived whenever a code arrives without a country, which also repairs a stored country that is wrong.
    const [updated] = await dataDb
      .update(schema.projects)
      .set({ ...input, ...(await marketFields(input, project.country)), domain: input.domain === undefined ? undefined : input.domain ? toDomain(input.domain) : null })
      .where(eq(schema.projects.id, project.id))
      .returning();
    return { ok: true, data: projectView(updated!, user.member?.role) };
  });

  /** The project's own monthly limit. Like the account's, only the signed-in user changes it: an agent cannot raise it. */
  app.put<{ Params: { projectId: string } }>("/projects/:projectId/limit", async (request) => {
    const user = await requireSessionUser(request);
    const project = await requireProject(user.id, request.params.projectId);
    const { monthlyLimitUsd } = parse(z.object({ monthlyLimitUsd: z.number().positive().max(100000).nullable() }), request.body);
    const [updated] = await dataDb.update(schema.projects).set({ monthlyLimitUsd }).where(eq(schema.projects.id, project.id)).returning();
    return { ok: true, data: projectView(updated!, user.member?.role) };
  });

  app.get<{ Params: { projectId: string } }>("/projects/:projectId/spend", async (request) => {
    const user = await requireUser(request);
    const project = await requireProject(user.id, request.params.projectId);
    return { ok: true, data: { monthUsd: Math.round((await monthSpend(user.id, project.id)) * 100) / 100, monthlyLimitUsd: project.monthlyLimitUsd } };
  });

  app.delete<{ Params: { projectId: string } }>("/projects/:projectId", async (request) => {
    const user = await requireUser(request);
    const project = await requireProject(user.id, request.params.projectId);
    await dataDb.delete(schema.projects).where(and(eq(schema.projects.id, project.id), eq(schema.projects.userId, user.id)));
    return { ok: true };
  });
}
