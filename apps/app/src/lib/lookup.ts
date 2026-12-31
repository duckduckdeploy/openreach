"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect } from "react";
import { api } from "./api";
import { takeAsked, useAsked } from "./intent";
import { lookupTarget } from "./scope";

export type Estimate = { min: number; max: number | null; formula?: string };
export type LookupResult<T> = { name: string; estimate: Estimate; data: T; costUsd: number; cached: boolean; fetchedAt: string };
/** Asked for a stored result only, and there is none: the price of getting one. */
type NotCached = { name: string; estimate: Estimate; notCached: true };

/**
 * Runs a paid lookup on demand: POST /projects/:id/lookups/:name in a project, or
 * POST /lookups/:name with the market in the query for the standalone tools (see scope.ts).
 * Nothing is fetched until `run` is called: lookups spend the user's HybridAPI credits, so they
 * must follow an explicit action. A repeat of the same input is served from the server cache
 * for free; pass { refresh: true } to pay for fresh data.
 */
export function useLookup<T, I extends object = Record<string, unknown>>(projectId: string, name: string) {
  const mutation = useMutation({
    mutationFn: ({ input, refresh }: { input: I; refresh?: boolean }) => {
      const { path, query } = lookupTarget(projectId, name);
      return api<LookupResult<T>>(path, { method: "POST", body: input, query: { ...query, refresh: refresh ? 1 : undefined } });
    },
  });
  return {
    run: (input: I, options?: { refresh?: boolean }) => mutation.mutate({ input, refresh: options?.refresh }),
    runAsync: (input: I, options?: { refresh?: boolean }) => mutation.mutateAsync({ input, refresh: options?.refresh }),
    result: mutation.data,
    data: mutation.data?.data,
    input: mutation.variables?.input,
    isPending: mutation.isPending,
    error: mutation.error,
    reset: mutation.reset,
  };
}

/**
 * A lookup driven by what is on screen: it loads whenever `input` is set and changes, and not while
 * it is null. The research tools derive every input from their URL, so a link, a reload or the
 * back button shows the same view; it pays only when the user pressed the search button (see intent.ts).
 * Otherwise it asks the server for a stored result, which is free, and without one sets `offer`, the
 * price to put on a button that calls `pay`. `refresh` pays for fresh data.
 */
export function useLookupQuery<T, I extends object = Record<string, unknown>>(scopeId: string, name: string, input: I | null) {
  const queryClient = useQueryClient();
  const key = ["lookup", scopeId, name, input ? JSON.stringify(input) : null];
  const view = `${usePathname()}?${useSearchParams()}`;
  const asked = useAsked(view);
  const call = <R = LookupResult<T>>(body: I, options: { refresh?: 1; cachedOnly?: 1 } = {}) => {
    const { path, query } = lookupTarget(scopeId, name);
    return api<R>(path, { method: "POST", body, query: { ...query, ...options } });
  };
  const query = useQuery<LookupResult<T> | NotCached>({
    queryKey: key,
    queryFn: () => (takeAsked(view) ? call(input as I) : call<LookupResult<T> | NotCached>(input as I, { cachedOnly: 1 })),
    enabled: input !== null,
    staleTime: Infinity,
    gcTime: 60 * 60_000,
    retry: false,
    refetchOnWindowFocus: false,
  });
  // The key travels with the request: the view may have moved on by the time the answer arrives.
  const store = (result: LookupResult<T>, { key: at }: { key: typeof key }) => queryClient.setQueryData(at, result);
  const refresh = useMutation({ mutationFn: (request: { key: typeof key; input: I }) => call(request.input, { refresh: 1 }), onSuccess: store });
  const pay = useMutation({ mutationFn: (request: { key: typeof key; input: I }) => call(request.input), onSuccess: store });
  const current = (mutation: { variables?: { key: typeof key } }) => JSON.stringify(mutation.variables?.key) === JSON.stringify(key);
  const paying = pay.isPending && current(pay);
  const result = query.data && !("notCached" in query.data) ? query.data : undefined;
  const settled = input !== null && !query.isFetching && !paying;
  // The button pressed for the view already on screen: no new URL, so nothing above would run.
  useEffect(() => {
    if (asked && settled && takeAsked(view) && !result) pay.mutate({ key, input: input as I });
  });
  return {
    result,
    data: result?.data,
    /** The price of this view, when nothing is stored for it and nobody has asked to pay yet. */
    offer: query.data && !result && !paying ? query.data.estimate : undefined,
    pay: () => input && !paying && pay.mutate({ key, input }),
    /** Running for an input with nothing to show yet. */
    loading: input !== null && (query.isPending || paying),
    error: query.error ?? (current(pay) ? pay.error : null) ?? (current(refresh) ? refresh.error : null),
    refresh: () => (input ? refresh.mutateAsync({ key, input }).catch(() => undefined) : Promise.resolve(undefined)),
    refreshing: refresh.isPending,
  };
}

export type LookupQuery<T> = ReturnType<typeof useLookupQuery<T>>;

export function downloadCsv(filename: string, rows: Record<string, unknown>[]) {
  if (!rows.length) return;
  const columns = Object.keys(rows[0] as object);
  const cell = (value: unknown) => {
    const text = value == null ? "" : Array.isArray(value) ? value.join("; ") : String(value);
    // Neutralise spreadsheet formulas and quote the field.
    const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
    return `"${safe.replaceAll('"', '""')}"`;
  };
  const csv = [columns.map(cell).join(","), ...rows.map((row) => columns.map((c) => cell(row[c])).join(","))].join("\n");
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}
