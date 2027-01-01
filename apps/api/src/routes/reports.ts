import { randomBytes } from "node:crypto";
import { and, desc, eq, sql } from "drizzle-orm";
import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import { dataDb, schema } from "../db";
import { env } from "../env";
import { type AuthedUser, EDIT, requireProject, requireSessionUser, requireUser, VIEW } from "../lib/context";
import { AppError, badRequest, notFound, parse, uuidParam } from "../lib/errors";
import { assertRoom } from "../lib/limits";
import { storable } from "../lib/text";
import { brandOf, buildReport, imageType, publicReport, reportInput } from "../services/reports";

type Report = typeof schema.reports.$inferSelect;

const MAX_LOGO_BYTES = 300_000;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

const linkOf = (report: Pick<Report, "shareToken">) => (report.shareToken ? `${env.APP_URL.replace(/\/+$/, "")}/r/${report.shareToken}` : null);
/** Its link is for the owner to hand out: others only learn that there is one. */
const listed = ({ data: _, shareToken, userId: __, ...report }: Report, user: AuthedUser) => ({ ...report, shared: shareToken !== null, link: user.member ? null : linkOf({ shareToken }), canShare: !user.member });

/** What is public under the owner's name, the owner alone changes. */
const assertMayChange = (report: Report, user: AuthedUser) => {
  if (user.member && report.shareToken) throw new AppError(403, "forbidden", "This report is shared with a link, so only the project's owner can change it");
};

async function requireReport(userId: string, reportId: string): Promise<Report> {
  const [row] = await dataDb
    .select({ report: schema.reports })
    .from(schema.reports)
    .innerJoin(schema.projects, eq(schema.projects.id, schema.reports.projectId))
    .where(and(eq(schema.reports.id, uuidParam(reportId, "Report")), eq(schema.projects.userId, userId)))
    .limit(1);
  if (!row) throw notFound("Report");
  return row.report;
}

async function sendLogo(reply: FastifyReply, userId: string) {
  const [brand] = await dataDb.select({ logo: schema.reportBrands.logo, type: schema.reportBrands.logoType }).from(schema.reportBrands).where(eq(schema.reportBrands.userId, userId)).limit(1);
  if (!brand?.logo || !brand.type) throw notFound("Logo");
  return reply.header("content-type", brand.type).header("x-content-type-options", "nosniff").header("cache-control", "private, max-age=300").send(Buffer.from(brand.logo));
}

/** Client reports: made from what a project already has, private until the user turns a link on. */
export async function reportRoutes(app: FastifyInstance) {
  app.get<{ Params: { projectId: string } }>("/projects/:projectId/reports", VIEW, async (request) => {
    const user = await requireUser(request);
    const project = await requireProject(user.id, request.params.projectId);
    const rows = await dataDb.select().from(schema.reports).where(eq(schema.reports.projectId, project.id)).orderBy(desc(schema.reports.createdAt)).limit(200);
    return { ok: true, data: rows.map((row) => listed(row, user)) };
  });

  app.post<{ Params: { projectId: string } }>("/projects/:projectId/reports", EDIT, async (request, reply) => {
    const user = await requireUser(request);
    const project = await requireProject(user.id, request.params.projectId);
    const input = parse(reportInput, request.body);
    await assertRoom(user.id, "reports", 1, user.member && project.id);
    const data = await buildReport(project, input.from, input.to, input.sections);
    const [row] = await dataDb
      .insert(schema.reports)
      .values({ projectId: project.id, userId: user.id, title: input.title ?? `Report for ${project.name}`, note: input.note, fromDay: input.from, toDay: input.to, data: storable(data) })
      .returning();
    return reply.status(201).send({ ok: true, data: { ...listed(row!, user), data } });
  });

  app.get<{ Params: { reportId: string } }>("/reports/:reportId", VIEW, async (request) => {
    const user = await requireUser(request);
    const report = await requireReport(user.id, request.params.reportId);
    return { ok: true, data: { ...listed(report, user), view: await publicReport(report) } };
  });

  /** The logo of whoever owns the project. */
  app.get<{ Params: { reportId: string } }>("/reports/:reportId/logo", VIEW, async (request, reply) => {
    const user = await requireUser(request);
    return sendLogo(reply, (await requireReport(user.id, request.params.reportId)).userId);
  });

  /** Title and note, and the link: `shared` turns it on or off. A link turned off never works again. */
  app.patch<{ Params: { reportId: string } }>("/reports/:reportId", EDIT, async (request) => {
    // Agents can write reports; only the user, signed in, shows one to others.
    const user = await requireSessionUser(request);
    const report = await requireReport(user.id, request.params.reportId);
    const input = parse(z.object({ title: z.string().trim().min(1).max(200).optional(), note: z.string().trim().max(3000).optional(), shared: z.boolean().optional() }), request.body);
    // Only when asked for, and never from the row read above: a link turned off meanwhile must stay dead.
    assertMayChange(report, user);
    if (user.member && input.shared !== undefined) throw new AppError(403, "forbidden", "Only the project's owner can share a report");
    const shareToken = input.shared === undefined ? undefined : input.shared ? sql`coalesce(${schema.reports.shareToken}, ${randomBytes(32).toString("base64url")})` : null;
    const [row] = await dataDb
      .update(schema.reports)
      .set({ title: input.title ?? report.title, note: input.note, shareToken })
      .where(eq(schema.reports.id, report.id))
      .returning();
    return { ok: true, data: listed(row!, user) };
  });

  app.delete<{ Params: { reportId: string } }>("/reports/:reportId", EDIT, async (request) => {
    const user = await requireUser(request);
    const report = await requireReport(user.id, request.params.reportId);
    assertMayChange(report, user);
    await dataDb.delete(schema.reports).where(eq(schema.reports.id, report.id));
    return { ok: true };
  });

  // ── The name and logo on reports ──────────────────────────────────────────
  app.get("/settings/report-brand", async (request) => {
    const user = await requireUser(request);
    return { ok: true, data: await brandOf(user.id) };
  });

  app.put("/settings/report-brand", async (request) => {
    const user = await requireSessionUser(request);
    const input = parse(z.object({ name: z.string().trim().max(120).nullable(), credit: z.boolean() }), request.body);
    const values = { name: input.name || null, credit: input.credit };
    await dataDb.insert(schema.reportBrands).values({ userId: user.id, ...values }).onConflictDoUpdate({ target: schema.reportBrands.userId, set: values });
    return { ok: true, data: await brandOf(user.id) };
  });

  app.get("/settings/report-brand/logo", async (request, reply) => sendLogo(reply, (await requireUser(request)).id));

  /** { image }: a PNG, JPEG or WebP, base64. */
  app.put("/settings/report-brand/logo", async (request) => {
    const user = await requireSessionUser(request);
    const { image } = parse(z.object({ image: z.string().min(1).max(Math.ceil(MAX_LOGO_BYTES / 3) * 4 + 4, "Use a picture under 300 KB") }), request.body);
    const logo = Buffer.from(image, "base64");
    const logoType = imageType(logo);
    if (!logoType) throw badRequest("Use a PNG, JPEG or WebP picture");
    await dataDb.insert(schema.reportBrands).values({ userId: user.id, logo, logoType }).onConflictDoUpdate({ target: schema.reportBrands.userId, set: { logo, logoType } });
    return { ok: true, data: await brandOf(user.id) };
  });

  app.delete("/settings/report-brand/logo", async (request) => {
    const user = await requireSessionUser(request);
    await dataDb.update(schema.reportBrands).set({ logo: null, logoType: null }).where(eq(schema.reportBrands.userId, user.id));
    return { ok: true, data: await brandOf(user.id) };
  });

  // ── For anyone with the link ──────────────────────────────────────────────
  const shared = async (token: string) => {
    const [report] = TOKEN.test(token) ? await dataDb.select().from(schema.reports).where(eq(schema.reports.shareToken, token)).limit(1) : [];
    if (!report) throw notFound("Report");
    return report;
  };

  app.get<{ Params: { token: string } }>("/shared-reports/:token", async (request, reply) => {
    const report = await shared(request.params.token);
    // Turning the link off must work at once, also behind a proxy that caches.
    reply.header("cache-control", "no-store");
    return { ok: true, data: await publicReport(report) };
  });

  app.get<{ Params: { token: string } }>("/shared-reports/:token/logo", async (request, reply) => sendLogo(reply, (await shared(request.params.token)).userId));
}
