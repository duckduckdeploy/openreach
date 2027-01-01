import { count, eq } from "drizzle-orm";
import { dataDb, schema } from "../db";
import { z } from "zod";
import { AppError, parse } from "./errors";

/** What one account may keep. Far above real use: these stop one account from filling the server for everyone. */
export const MAX_PROJECTS = 100;
export const MAX_MONITORS = 50;
export const MAX_SAVED = 50_000;
/** Bytes of JSON in a project's context notes. */
export const MAX_CONTEXT_BYTES = 20_000;

/** The spending ceiling of a request (?maxCostUsd=), if it gave one. */
export const ceilingOf = (raw: string | undefined) => parse(z.object({ maxCostUsd: z.coerce.number().positive().finite().optional() }), { maxCostUsd: raw || undefined }).maxCostUsd;

const limitReached = (message: string) => new AppError(409, "limit_reached", message);

export async function assertProjectRoom(userId: string) {
  const [row] = await dataDb.select({ n: count() }).from(schema.projects).where(eq(schema.projects.userId, userId));
  if ((row?.n ?? 0) >= MAX_PROJECTS) throw limitReached(`An account can have ${MAX_PROJECTS} projects. Delete one to add another.`);
}

/** Room for `adding` more rows across all of the user's projects. */
export async function assertRoom(userId: string, kind: "monitors" | "leads" | "creators", adding = 1) {
  const table = schema[kind];
  const [row] = await dataDb.select({ n: count() }).from(table).innerJoin(schema.projects, eq(schema.projects.id, table.projectId)).where(eq(schema.projects.userId, userId));
  const max = kind === "monitors" ? MAX_MONITORS : MAX_SAVED;
  if ((row?.n ?? 0) + adding > max) throw limitReached(`An account can have ${max.toLocaleString("en-US")} ${kind === "monitors" ? "monitors" : `saved ${kind}`}. Delete some to add more.`);
}
