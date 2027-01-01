import { DrizzleQueryError } from "drizzle-orm";
import type { FastifyRequest } from "fastify";

/** The query builder's errors spell out every value of the query (key hashes, encrypted keys, user text): keep only why it failed. */
export function safeError(error: unknown): unknown {
  if (!(error instanceof DrizzleQueryError)) return error;
  const cause = error.cause as (Error & { code?: string }) | undefined;
  const safe = new Error(`Database query failed: ${cause?.message ?? "unknown reason"}`);
  safe.stack = `${safe.message}\n${(error.stack ?? "").split("\n").filter((line) => /^\s+at /.test(line)).join("\n")}`;
  return Object.assign(safe, { code: cause?.code });
}

/** Links that open something by themselves (a CSV feed, a shared report) are keys: the log keeps only their start. */
export const loggedUrl = (url: string) => url.replace(/((?:\/|%2F|%252F)(?:feeds|shared-reports|invites?)(?:\/|%2F|%252F)[\w-]{6})[\w-]+/gi, "$1…");

/** What Fastify logs about a request, without the keys some addresses carry. */
export const loggedRequest = (request: FastifyRequest) => ({ method: request.method, url: loggedUrl(request.url), host: request.host, remoteAddress: request.ip, remotePort: request.socket?.remotePort });
