import { desc, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { dataDb, schema } from "../db";
import { requireProject, requireSessionUser, requireUser } from "../lib/context";
import { badRequest, parse } from "../lib/errors";
import { connectionInput, connectionPatch, connectionView, createConnection, deliver, feedCsv, linkOf, recordDelivery, requireConnection, testNews } from "../services/connections";
import { checkHubspotKey, exportToHubspot } from "../services/hubspot";

/**
 * Where a project sends its news and who reads its lists. Only the signed-in user sets these up: an
 * agent that read a stranger's page must not be able to point the user's leads somewhere new.
 */
export async function connectionRoutes(app: FastifyInstance) {
  app.get<{ Params: { projectId: string } }>("/projects/:projectId/connections", async (request) => {
    const user = await requireUser(request);
    const project = await requireProject(user.id, request.params.projectId);
    const rows = await dataDb.select().from(schema.connections).where(eq(schema.connections.projectId, project.id)).orderBy(desc(schema.connections.createdAt));
    return { ok: true, data: rows.map(connectionView) };
  });

  app.post<{ Params: { projectId: string } }>("/projects/:projectId/connections", async (request, reply) => {
    const user = await requireSessionUser(request);
    const project = await requireProject(user.id, request.params.projectId);
    const input = parse(connectionInput, request.body);
    if (input.kind === "hubspot") await checkHubspotKey(input.token);
    return reply.status(201).send({ ok: true, data: await createConnection(project.id, input) });
  });

  app.patch<{ Params: { connectionId: string } }>("/connections/:connectionId", async (request) => {
    const user = await requireSessionUser(request);
    const { connection } = await requireConnection(user.id, request.params.connectionId);
    const input = parse(connectionPatch, request.body);
    const [row] = await dataDb
      .update(schema.connections)
      .set({ ...input, name: input.name ?? connection.name, ...(input.active ? { failures: 0, lastError: null } : {}) })
      .where(eq(schema.connections.id, connection.id))
      .returning();
    return { ok: true, data: connectionView(row!) };
  });

  app.delete<{ Params: { connectionId: string } }>("/connections/:connectionId", async (request) => {
    const user = await requireSessionUser(request);
    const { connection } = await requireConnection(user.id, request.params.connectionId);
    await dataDb.delete(schema.connections).where(eq(schema.connections.id, connection.id));
    return { ok: true };
  });

  /** Sends a test message now and says how it went. */
  app.post<{ Params: { connectionId: string } }>("/connections/:connectionId/test", async (request) => {
    const user = await requireSessionUser(request);
    const { connection, project } = await requireConnection(user.id, request.params.connectionId);
    if (connection.kind !== "slack" && connection.kind !== "webhook") throw badRequest("Only Slack and webhooks can be tested");
    const problem = await deliver(connection, testNews(project), []);
    await recordDelivery(connection.id, problem);
    return { ok: true, data: { sent: problem === null, problem } };
  });

  /** A live CSV link, to copy again. */
  app.get<{ Params: { connectionId: string } }>("/connections/:connectionId/link", async (request) => {
    const user = await requireSessionUser(request);
    return { ok: true, data: { link: linkOf((await requireConnection(user.id, request.params.connectionId)).connection) } };
  });

  /** Adds saved leads to the HubSpot account the user connected. Free. */
  app.post<{ Params: { projectId: string } }>("/projects/:projectId/leads/hubspot", async (request) => {
    const user = await requireUser(request);
    const project = await requireProject(user.id, request.params.projectId);
    const { ids } = parse(z.object({ ids: z.array(z.string().uuid()).min(1).max(500) }), request.body);
    return { ok: true, data: await exportToHubspot(project.id, ids) };
  });

  /** For a spreadsheet: no sign-in, the link is the key. */
  app.get<{ Params: { token: string } }>("/feeds/:token", async (request, reply) => {
    const { name, body } = await feedCsv(request.params.token);
    return reply.header("content-type", "text/csv; charset=utf-8").header("content-disposition", `attachment; filename="${name}.csv"`).header("cache-control", "no-store").header("x-content-type-options", "nosniff").send(body);
  });
}
