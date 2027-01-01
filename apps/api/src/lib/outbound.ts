import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import http from "node:http";
import https from "node:https";
import { BlockList, isIP } from "node:net";
import { env } from "../env";
import { badRequest } from "./errors";

/**
 * Requests to addresses users type in. This server can reach things the user cannot (its own
 * database, a cloud's metadata service), so only public addresses over HTTPS are allowed, checked
 * on the address actually connected to: a name that changes between a check and the call gains
 * nothing. Redirects are not followed.
 */
const reserved = new BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24],
  ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) reserved.addSubnet(network, prefix, "ipv4");
// Inside the public IPv6 range, but able to stand for a private IPv4 address, or for documentation.
for (const [network, prefix] of [["2001::", 23], ["2001:db8::", 32], ["2002::", 16], ["3fff::", 20]] as const) reserved.addSubnet(network, prefix, "ipv6");
const globalV6 = new BlockList();
globalV6.addSubnet("2000::", 3, "ipv6");

export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return !reserved.check(address, "ipv4");
  return family === 6 && globalV6.check(address, "ipv6") && !reserved.check(address, "ipv6");
}

const open = () => env.WEBHOOK_ALLOW_PRIVATE === "true";

/** A URL a webhook may use, or a plain refusal. */
export function webhookUrl(input: string): URL {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    throw badRequest("Enter a full address, like https://example.com/hook");
  }
  if (url.username || url.password) throw badRequest("Leave the user name and password out of the address");
  if (open() && (url.protocol === "http:" || url.protocol === "https:")) return url;
  if (url.protocol !== "https:" || (url.port && url.port !== "443")) throw badRequest("The address must start with https:// and use the standard port");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (isIP(host) || !host.includes(".") || /\.(local|localhost|internal|lan|home|test)\.?$/i.test(host)) throw badRequest("Use a public web address");
  return url;
}

type Callback = (error: Error | null, address?: string | LookupAddress[], family?: number) => void;

/** Used for the connection itself, so what is checked is what is connected to. */
export const publicLookup = (host: string, options: { all?: boolean }, done: Callback) =>
  dnsLookup(host, { all: true }, (error, found) => {
    if (error) return done(error);
    const first = found[0];
    if (!first || (!open() && !found.every((item) => isPublicAddress(item.address)))) return done(new Error("That address is not public"));
    return options.all ? done(null, found) : done(null, first.address, first.family);
  });

export type Reply = { status: number; text: string; retryAfter: number | null };

/** Posts JSON and reads at most `maxBytes` of the answer. Throws when there is none. */
export function postJson(url: URL | string, body: string, { headers = {}, timeoutMs = 10_000, maxBytes = 20_000 }: { headers?: Record<string, string>; timeoutMs?: number; maxBytes?: number } = {}): Promise<Reply> {
  const target = webhookUrl(String(url));
  return new Promise((resolve, reject) => {
    const request = (target.protocol === "http:" ? http : https).request(
      target,
      { method: "POST", lookup: publicLookup as never, agent: false, headers: { "content-type": "application/json", "user-agent": "OpenReach", "content-length": Buffer.byteLength(body), ...headers } },
      (response) => {
        const chunks: Buffer[] = [];
        let size = 0;
        const finish = () => {
          clearTimeout(timer);
          const wait = Number(response.headers["retry-after"]);
          resolve({ status: response.statusCode ?? 0, text: Buffer.concat(chunks).toString("utf8"), retryAfter: Number.isFinite(wait) && wait > 0 ? wait : null });
        };
        response.on("data", (chunk: Buffer) => {
          if (size >= maxBytes) return;
          chunks.push(chunk.subarray(0, maxBytes - size));
          size += chunk.length;
          if (size >= maxBytes) {
            finish();
            request.destroy();
          }
        });
        response.on("end", finish);
        response.on("error", reject);
      },
    );
    // For the whole exchange: a server that answers a byte at a time does not hold a worker.
    const timer = setTimeout(() => request.destroy(new Error("No answer in time")), timeoutMs);
    request.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    request.end(body);
  });
}
