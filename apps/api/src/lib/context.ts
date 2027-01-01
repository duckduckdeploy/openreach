import type { MemberRole } from "@openreach/shared";
import { and, eq, inArray } from "drizzle-orm";
import type { FastifyRequest } from "fastify";
import { dataDb, db, schema } from "../db";
import { auth } from "./auth";
import { sha256 } from "./crypto";
import { AppError, notFound, unauthorized } from "./errors";
import { userForAccessToken } from "../services/oauth";

/** How the request authenticated. Only "session" may manage keys, Google links and connected apps. */
export type AuthedUser = {
  id: string;
  email: string;
  name: string;
  via: "session" | "api_key" | "oauth";
  /** Set when someone works in a project shared with them: `id` is then the project's owner, whose key and limits apply. */
  member?: { id: string; role: MemberRole };
};

declare module "fastify" {
  interface FastifyRequest {
    /** Set when the answer goes to someone the project is shared with. */
    forMember?: boolean;
  }
  interface FastifyContextConfig {
    /** The least a member of the project must be allowed to do to use this route. Unset: the owner only. */
    members?: MemberRole;
  }
}
/** Route options: open to everyone in the project, or to those who may work in it. */
export const VIEW = { config: { members: "view" } } as const;
export const EDIT = { config: { members: "edit" } } as const;

function toHeaders(request: FastifyRequest): Headers {
  const headers = new Headers();
  for (const [name, value] of Object.entries(request.headers)) {
    if (value === undefined) continue;
    headers.set(name, Array.isArray(value) ? value.join(", ") : value);
  }
  return headers;
}

export async function resolveUser(request: FastifyRequest): Promise<AuthedUser | null> {
  const authorization = request.headers.authorization;
  // An OAuth access token, issued to an MCP client such as ChatGPT. Checked before API keys,
  // which share the oreach_ prefix; an API key whose random part happens to start with at_ falls
  // through to the key lookup below.
  if (authorization?.startsWith("Bearer oreach_at_")) {
    const user = await userForAccessToken(authorization.slice("Bearer ".length).trim());
    if (user) return { ...user, via: "oauth" };
  }
  if (authorization?.startsWith("Bearer oreach_")) {
    const hash = sha256(authorization.slice("Bearer ".length).trim());
    const [row] = await db
      .select({ keyId: schema.apiKeys.id, id: schema.user.id, email: schema.user.email, name: schema.user.name })
      .from(schema.apiKeys)
      .innerJoin(schema.user, eq(schema.user.id, schema.apiKeys.userId))
      .where(eq(schema.apiKeys.hash, hash))
      .limit(1);
    if (!row) return null;
    void db.update(schema.apiKeys).set({ lastUsedAt: new Date() }).where(eq(schema.apiKeys.id, row.keyId)).catch(() => {});
    return { id: row.id, email: row.email, name: row.name, via: "api_key" };
  }
  // Any other Authorization header is refused rather than falling back to the session cookie.
  if (authorization) return null;
  const session = await auth.api.getSession({ headers: toHeaders(request) });
  if (!session) return null;
  return { id: session.user.id, email: session.user.email, name: session.user.name, via: "session" };
}

export async function requireUser(request: FastifyRequest): Promise<AuthedUser> {
  const user = await resolveUser(request);
  if (!user) throw unauthorized();
  // The consent screen promises this. No MCP tool deletes anything either.
  if (user.via === "oauth" && request.method === "DELETE") throw new AppError(403, "forbidden", "Connected apps cannot delete anything. Do this from the dashboard");
  const needed = request.routeOptions.config.members;
  return needed ? withMembership(user, request, needed) : user;
}

/** The project a route is about, from the ID in its address. */
function projectOf(request: FastifyRequest) {
  const params = request.params as Record<string, string | undefined>;
  const url = request.routeOptions.url ?? "";
  const { monitors, monitorRuns, leadChecks, leadSearches, reviewWatches, reports } = schema;
  const [id, table] = params.projectId
    ? [params.projectId, null]
    : params.monitorId
      ? [params.monitorId, monitors]
      : params.searchId
        ? [params.searchId, leadSearches]
        : params.watchId
          ? [params.watchId, reviewWatches]
          : params.reportId
            ? [params.reportId, reports]
            : [params.runId, url.includes("/monitor-runs/") ? monitorRuns : leadChecks];
  if (!id || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) return null;
  return table ? dataDb.select({ id: table.projectId }).from(table).where(eq(table.id, id)) : id;
}

/**
 * Lets a member through as the project's owner, so every check, key and limit behind this one works
 * as it does for the owner. Anyone else goes on as themselves and finds nothing. This is the only
 * place that does it, and only for routes marked VIEW or EDIT.
 */
async function withMembership(user: AuthedUser, request: FastifyRequest, needed: MemberRole): Promise<AuthedUser> {
  const project = projectOf(request);
  if (!project) return user;
  const [found] = await dataDb
    .select({ ownerId: schema.projects.userId, role: schema.projectMembers.role })
    .from(schema.projectMembers)
    .innerJoin(schema.projects, eq(schema.projects.id, schema.projectMembers.projectId))
    .where(and(eq(schema.projectMembers.userId, user.id), typeof project === "string" ? eq(schema.projectMembers.projectId, project) : inArray(schema.projectMembers.projectId, project)))
    .limit(1);
  if (!found) return user;
  if (needed === "edit" && found.role !== "edit") throw new AppError(403, "view_only", "You can look at this project but not change it. Ask its owner for more access.");
  request.forMember = true;
  return { ...user, id: found.ownerId, member: { id: user.id, role: found.role } };
}

/**
 * For routes that change spending, keys or connections. API keys and OAuth tokens
 * (agents, connected apps) may read and run, but not raise their own limits.
 */
export async function requireSessionUser(request: FastifyRequest): Promise<AuthedUser> {
  const user = await requireUser(request);
  if (user.via !== "session") throw new AppError(403, "forbidden", "Change this from the dashboard, signed in");
  return user;
}

export async function requireProject(userId: string, projectId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(projectId)) throw notFound("Project");
  const [project] = await dataDb
    .select()
    .from(schema.projects)
    .where(and(eq(schema.projects.id, projectId), eq(schema.projects.userId, userId)))
    .limit(1);
  if (!project) throw notFound("Project");
  return project;
}

export { toHeaders };
