import { DrizzleQueryError } from "drizzle-orm";

/** The query builder's errors spell out every value of the query (key hashes, encrypted keys, user text): keep only why it failed. */
export function safeError(error: unknown): unknown {
  if (!(error instanceof DrizzleQueryError)) return error;
  const cause = error.cause as (Error & { code?: string }) | undefined;
  const safe = new Error(`Database query failed: ${cause?.message ?? "unknown reason"}`);
  safe.stack = `${safe.message}\n${(error.stack ?? "").split("\n").filter((line) => /^\s+at /.test(line)).join("\n")}`;
  return Object.assign(safe, { code: cause?.code });
}
