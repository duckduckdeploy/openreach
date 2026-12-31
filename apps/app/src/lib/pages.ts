import { api } from "./api";

/** Every row of a paged list, for exports: the table on screen holds only the pages loaded so far. */
export async function fetchAll<T>(path: string, key: string, query: Record<string, string | number | undefined> = {}, pageSize = 1000): Promise<T[]> {
  const rows: T[] = [];
  while (true) {
    const page = (await api<Record<string, T[]>>(path, { query: { ...query, limit: pageSize, offset: rows.length } }))[key] ?? [];
    rows.push(...page);
    if (page.length < pageSize) return rows;
  }
}

/** Sends a long list of IDs in parts: the API takes at most 1,000 at a time. */
export async function inChunks(ids: string[], send: (part: string[]) => Promise<unknown>) {
  for (let start = 0; start < ids.length; start += 1000) await send(ids.slice(start, start + 1000));
}
