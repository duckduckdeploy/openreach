import { count, eq } from "drizzle-orm";
import { dataDb, schema } from "../db";
import { z } from "zod";
import { AppError, parse } from "./errors";

/** What one account may keep. Far above real use: these stop one account from filling the server for everyone. */
export const MAX_PROJECTS = 100;
export const MAX_MONITORS = 50;
export const MAX_REVIEW_WATCHES = 100;
export const MAX_REPORTS = 1000;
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

/** Room for `adding` more rows across all of the owner's projects. Someone a project is shared with (`shared`: its ID) can fill half of that at most. */
const ROOM = {
  monitors: { max: MAX_MONITORS, name: "monitors" },
  reviewWatches: { max: MAX_REVIEW_WATCHES, name: "businesses with watched reviews" },
  reports: { max: MAX_REPORTS, name: "reports" },
  leads: { max: MAX_SAVED, name: "saved leads" },
  creators: { max: MAX_SAVED, name: "saved creators" },
};

export async function assertRoom(userId: string, kind: keyof typeof ROOM, adding = 1, shared?: string) {
  const table = schema[kind];
  const [row] = await dataDb.select({ n: count() }).from(table).innerJoin(schema.projects, eq(schema.projects.id, table.projectId)).where(eq(schema.projects.userId, userId));
  const { max, name } = ROOM[kind];
  if (shared) {
    const [here] = await dataDb.select({ n: count() }).from(table).where(eq(table.projectId, shared));
    if ((here?.n ?? 0) + adding > max / 2) throw limitReached(`A shared project can have ${(max / 2).toLocaleString("en-US")} ${name}. Ask its owner to add more.`);
  }
  if ((row?.n ?? 0) + adding > max) throw limitReached(`An account can have ${max.toLocaleString("en-US")} ${name}. Delete some to add more.`);
}
