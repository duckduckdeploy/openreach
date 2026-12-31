import { z } from "zod";

/**
 * Optional details of a saved lead or creator. They come back from our own results or from an agent, so a
 * long or odd value is shortened or dropped instead of refusing the row; unknown fields are never stored.
 */
export const clipped = (max: number) => z.string().transform((value) => value.slice(0, max));
export const optionalText = (max: number) => clipped(max).nullable().optional().catch(null);
export const optionalNumber = z.number().nullable().optional().catch(null);
export const optionalFlag = z.boolean().nullable().optional().catch(null);
export const textList = (items: number, max: number) =>
  z
    .array(clipped(max))
    .transform((list) => list.slice(0, items))
    .catch([]);
export const optionalList = (items: number, max: number) =>
  z
    .array(clipped(max))
    .transform((list) => list.slice(0, items))
    .optional()
    .catch(undefined);
