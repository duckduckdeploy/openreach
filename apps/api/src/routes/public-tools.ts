import { isIP } from "node:net";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { env } from "../env";
import { runPublicTool } from "../services/public-tools";

/** One home or office usually holds a whole /64 of IPv6, so its addresses count as one visitor. */
function network(address: string) {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address)?.[1];
  if (mapped) return mapped;
  if (isIP(address) !== 6) return address;
  const [head = "", tail] = address.toLowerCase().split("%")[0]!.split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const all = tail === undefined ? left : [...left, ...Array<string>(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right];
  return `${all.slice(0, 4).map((part) => Number.parseInt(part, 16).toString(16)).join(":")}::/64`;
}

/** The visitor's address: the edge proxy's header when one is set (CLIENT_IP_HEADER), else the socket. */
export function visitorOf(request: FastifyRequest) {
  const header = env.CLIENT_IP_HEADER ? request.headers[env.CLIENT_IP_HEADER.toLowerCase()] : undefined;
  return network((Array.isArray(header) ? header[0] : header) || request.ip);
}

/** Free tools for the public website (services/public-tools.ts). No account, no cookies. */
export async function publicToolRoutes(app: FastifyInstance) {
  app.post<{ Params: { tool: string } }>("/public/tools/:tool", async (request) => {
    const result = await runPublicTool(request.params.tool, request.body, visitorOf(request));
    return { ok: true, data: result.data, cached: result.cached, remaining: result.remaining };
  });
}
