import { CONTACT_CHANNELS, PIPELINE } from "@openreach/shared";
import { and, asc, count, desc, eq, inArray, lte, notInArray, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { dataDb, schema } from "../db";
import { EDIT, requireProject, requireUser, VIEW } from "../lib/context";
import { day, today } from "../lib/dates";
import { AppError, notFound, parse, uuidParam } from "../lib/errors";
import { ceilingOf } from "../lib/limits";
import { getYep } from "../lib/yep";
import { draftEstimate, draftForLeads, draftInput } from "../services/drafts";
import { withReasons } from "../services/lead-checks";
import { assertWithinCeiling } from "../services/run-lookup";

const MAX_CONTACTS = 500;

const person = { leadId: z.string().uuid().optional(), creatorId: z.string().uuid().optional() };
const onePerson = (value: { leadId?: string; creatorId?: string }) => Boolean(value.leadId) !== Boolean(value.creatorId);
const ONE_PERSON = "Name either a lead or a creator";

const contactInput = z
  .object({
    ...person,
    channel: z.enum(CONTACT_CHANNELS),
    note: z.string().trim().max(2000).default(""),
    contactedOn: day.optional(),
    /** When to get back to them; null for never. Left out, a date that has come is cleared. */
    nextContactOn: day.nullable().optional(),
    status: z.enum(PIPELINE).optional(),
  })
  .refine(onePerson, ONE_PERSON);

/** Writing to people and keeping track of it. Nothing here sends anything: the user does. */
export async function outreachRoutes(app: FastifyInstance) {
  /** Writes drafts for saved leads. Paid; ?dryRun=1 for the price, ?maxCostUsd= for a ceiling. */
  app.post<{ Params: { projectId: string }; Querystring: { dryRun?: string; maxCostUsd?: string } }>("/projects/:projectId/leads/drafts", EDIT, async (request) => {
    const user = await requireUser(request);
    const project = await requireProject(user.id, request.params.projectId);
    const input = parse(draftInput, request.body);
    const rows = await dataDb.select().from(schema.leads).where(and(eq(schema.leads.projectId, project.id), inArray(schema.leads.id, input.ids)));
    const estimate = draftEstimate(rows.length);
    if (request.query.dryRun === "1") return { ok: true, data: { estimate, leads: rows.length, dryRun: true } };
    const maxCostUsd = ceilingOf(request.query.maxCostUsd);
    assertWithinCeiling(estimate, maxCostUsd);
    if (!rows.length) throw notFound("Lead");
    const yep = await getYep({ userId: user.id, projectId: project.id, feature: "drafts" });
    return { ok: true, data: await draftForLeads(yep, rows, project, input, maxCostUsd) };
  });

  app.get<{ Params: { projectId: string }; Querystring: Record<string, string | undefined> }>("/projects/:projectId/contacts", VIEW, async (request) => {
    const user = await requireUser(request);
    const project = await requireProject(user.id, request.params.projectId);
    const q = parse(z.object(person).refine(onePerson, ONE_PERSON), request.query);
    const rows = await dataDb
      .select()
      .from(schema.contacts)
      .where(and(eq(schema.contacts.projectId, project.id), q.leadId ? eq(schema.contacts.leadId, q.leadId) : eq(schema.contacts.creatorId, q.creatorId as string)))
      .orderBy(desc(schema.contacts.contactedOn), desc(schema.contacts.createdAt))
      .limit(MAX_CONTACTS);
    return { ok: true, data: rows };
  });

  /** Records that the user contacted someone, and moves them on in the list. */
  app.post<{ Params: { projectId: string } }>("/projects/:projectId/contacts", EDIT, async (request, reply) => {
    const user = await requireUser(request);
    const project = await requireProject(user.id, request.params.projectId);
    const input = parse(contactInput, request.body);
    const contactedOn = input.contactedOn ?? today();
    const table = input.leadId ? schema.leads : schema.creators;
    const id = (input.leadId ?? input.creatorId) as string;
    const contact = await dataDb.transaction(async (tx) => {
      const mine = and(eq(table.id, id), eq(table.projectId, project.id));
      // Locked, so entries made together cannot pass the limit or undo each other's dates.
      const [row] = await tx.select({ id: table.id }).from(table).where(mine).for("update");
      if (!row) throw notFound(input.leadId ? "Lead" : "Creator");
      const [kept] = await tx.select({ n: count() }).from(schema.contacts).where(eq(input.leadId ? schema.contacts.leadId : schema.contacts.creatorId, id));
      if ((kept?.n ?? 0) >= MAX_CONTACTS) throw new AppError(409, "limit_reached", `A history can have ${MAX_CONTACTS} entries.`);
      const [added] = await tx.insert(schema.contacts).values({ projectId: project.id, leadId: input.leadId, creatorId: input.creatorId, channel: input.channel, note: input.note, contactedOn }).returning();
      await tx
        .update(table)
        .set({
          lastContactedOn: sql`greatest(${table.lastContactedOn}, ${contactedOn}::date)`,
          nextContactOn: input.nextContactOn !== undefined ? input.nextContactOn : sql`case when ${table.nextContactOn} <= ${contactedOn}::date then null else ${table.nextContactOn} end`,
          status: input.status ?? sql`case when ${table.status} in ('new', 'to_contact') then 'contacted' else ${table.status} end`,
          updatedAt: new Date(),
        })
        .where(mine);
      return added;
    });
    return reply.status(201).send({ ok: true, data: contact });
  });

  /** Takes back an entry made by mistake. */
  app.delete<{ Params: { projectId: string; contactId: string } }>("/projects/:projectId/contacts/:contactId", EDIT, async (request) => {
    const user = await requireUser(request);
    const project = await requireProject(user.id, request.params.projectId);
    const id = uuidParam(request.params.contactId, "Contact");
    const [gone] = await dataDb.delete(schema.contacts).where(and(eq(schema.contacts.id, id), eq(schema.contacts.projectId, project.id))).returning();
    if (!gone) throw notFound("Contact");
    const table = gone.leadId ? schema.leads : schema.creators;
    const column = gone.leadId ? schema.contacts.leadId : schema.contacts.creatorId;
    const personId = (gone.leadId ?? gone.creatorId) as string;
    await dataDb
      .update(table)
      .set({ lastContactedOn: sql`(select max(${schema.contacts.contactedOn}) from ${schema.contacts} where ${column} = ${personId}::uuid)` })
      .where(eq(table.id, personId));
    return { ok: true };
  });

  /** Everyone whose next contact is due by a day (today unless given), the longest waiting first. Won and lost ones are done. */
  app.get<{ Params: { projectId: string }; Querystring: Record<string, string | undefined> }>("/projects/:projectId/follow-ups", VIEW, async (request) => {
    const user = await requireUser(request);
    const project = await requireProject(user.id, request.params.projectId);
    const q = parse(z.object({ by: day.optional(), limit: z.coerce.number().int().min(1).max(500).default(200) }), request.query);
    const by = q.by ?? today();
    const due = (table: typeof schema.leads | typeof schema.creators) => and(eq(table.projectId, project.id), lte(table.nextContactOn, by), notInArray(table.status, ["won", "lost"]));
    const [leads, creators, [leadCount], [creatorCount]] = await Promise.all([
      dataDb.select().from(schema.leads).where(due(schema.leads)).orderBy(asc(schema.leads.nextContactOn), desc(schema.leads.score)).limit(q.limit),
      dataDb.select().from(schema.creators).where(due(schema.creators)).orderBy(asc(schema.creators.nextContactOn), asc(schema.creators.createdAt)).limit(q.limit),
      dataDb.select({ n: count() }).from(schema.leads).where(due(schema.leads)),
      dataDb.select({ n: count() }).from(schema.creators).where(due(schema.creators)),
    ]);
    return { ok: true, data: { by, total: (leadCount?.n ?? 0) + (creatorCount?.n ?? 0), leads: leads.map(withReasons), creators } };
  });
}
