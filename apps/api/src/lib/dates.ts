import { z } from "zod";

/** A calendar day, "2027-01-31". Follow-ups are days, not times, so no time zone can move them. */
export const day = z.iso.date();
export const today = (now = new Date()) => now.toISOString().slice(0, 10);
