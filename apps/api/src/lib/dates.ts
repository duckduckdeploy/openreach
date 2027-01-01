import { z } from "zod";

/** A calendar day, "2027-01-31". Follow-ups are days, not times, so no time zone can move them. */
export const day = z.iso.date().refine((value) => value >= "2000" && value < "2100", "Use a date between 2000 and 2099");
export const today = (now = new Date()) => now.toISOString().slice(0, 10);
