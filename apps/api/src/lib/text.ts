/** A value Postgres can store as JSON: cutting text can split an emoji in two, and neither half nor a null character is allowed. */
export const storable = <T>(value: T): T => JSON.parse(JSON.stringify(value, (_key, inner) => (typeof inner === "string" ? Buffer.from(inner, "utf8").toString("utf8").replaceAll("\0", "") : inner))) as T;
