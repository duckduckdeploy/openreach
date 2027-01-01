import { MEMBER_ROLES } from "@openreach/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireProject, requireSessionUser } from "../lib/context";
import { parse, uuidParam } from "../lib/errors";
import { acceptInvite, changeMember, invite, inviteDetails, leaveProject, listMembers, removeMember } from "../services/members";

const role = z.enum(MEMBER_ROLES);

/** Who else may open a project. Its owner decides, signed in: neither agents nor the people invited can let anyone in. */
export async function memberRoutes(app: FastifyInstance) {
  app.get<{ Params: { projectId: string } }>("/projects/:projectId/members", async (request) => {
    const user = await requireSessionUser(request);
    return { ok: true, data: await listMembers((await requireProject(user.id, request.params.projectId)).id) };
  });

  app.post<{ Params: { projectId: string } }>("/projects/:projectId/members", async (request, reply) => {
    const user = await requireSessionUser(request);
    const project = await requireProject(user.id, request.params.projectId);
    const input = parse(z.object({ email: z.string().trim().email().max(254), role }), request.body);
    return reply.status(201).send({ ok: true, data: await invite(user, project, input) });
  });

  app.patch<{ Params: { projectId: string; memberId: string } }>("/projects/:projectId/members/:memberId", async (request) => {
    const user = await requireSessionUser(request);
    const project = await requireProject(user.id, request.params.projectId);
    return { ok: true, data: await changeMember(project.id, uuidParam(request.params.memberId, "Person"), parse(z.object({ role }), request.body).role) };
  });

  app.delete<{ Params: { projectId: string; memberId: string } }>("/projects/:projectId/members/:memberId", async (request) => {
    const user = await requireSessionUser(request);
    const project = await requireProject(user.id, request.params.projectId);
    await removeMember(project.id, uuidParam(request.params.memberId, "Person"));
    return { ok: true };
  });

  /** Leaves a project someone else shared. */
  app.delete<{ Params: { projectId: string } }>("/projects/:projectId/membership", async (request) => {
    const user = await requireSessionUser(request);
    await leaveProject(user.id, uuidParam(request.params.projectId, "Project"));
    return { ok: true };
  });

  // The link is the key; it shows who invited whom before signing in.
  app.get<{ Params: { token: string } }>("/invites/:token", async (request, reply) => reply.header("cache-control", "no-store").send({ ok: true, data: await inviteDetails(request.params.token) }));

  app.post<{ Params: { token: string } }>("/invites/:token/accept", async (request) => ({ ok: true, data: await acceptInvite(await requireSessionUser(request), request.params.token) }));
}
