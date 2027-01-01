/** A value Postgres can store as JSON: cutting text can split an emoji in two, and neither half nor a null character is allowed. */
export const storable = <T>(value: T): T => JSON.parse(JSON.stringify(value, (_key, inner) => (typeof inner === "string" ? Buffer.from(inner, "utf8").toString("utf8").replaceAll("\0", "") : inner))) as T;

/** An answer without the account IDs its rows carry. */
export const withoutUserIds = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(withoutUserIds);
  if (!value || typeof value !== "object" || value instanceof Date) return value;
  return Object.fromEntries(Object.entries(value).filter(([key]) => key !== "userId").map(([key, inner]) => [key, withoutUserIds(inner)]));
};

/** Cut at a word, with "…", when longer than `max`. */
export function clipWords(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > max / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
}
