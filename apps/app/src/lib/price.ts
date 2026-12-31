import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { api, usd } from "./api";
import { lookupTarget } from "./scope";

export type PriceRange = { min: number; max: number | null };
export type MonitorEstimate = { run: PriceRange; month: PriceRange };

/** "$0.23", "$0.20–$0.30", or "from $0.24" when the AI check, priced by tokens, leaves no fixed maximum. */
export function priceRange({ min, max }: PriceRange) {
  if (max == null) return `from ${usd(min)}`;
  if (max === 0) return "free";
  if (min === 0) return `up to ${usd(max)}`;
  return max > min ? `${usd(min)}–${usd(max)}` : usd(min);
}

/** A monitor's price per run and, when it runs on a schedule, per month. */
export function monitorPrice({ run, month }: MonitorEstimate) {
  if (run.max === 0) return "free to run";
  return month.min > 0 || (month.max ?? 0) > 0 ? `${priceRange(run)} a run, ${priceRange(month)} a month` : `${priceRange(run)} a run`;
}

type DryRun = { path: string; query?: Record<string, string | number | undefined>; body: object };

/**
 * The price of a paid request, from its own dry run: nothing is saved or spent. Debounced while the
 * request changes; `checking` is true while the price shown would belong to an earlier one.
 */
export function useDryRun<E>(request: DryRun | null) {
  const serialised = request ? JSON.stringify(request) : null;
  const [settled, setSettled] = useState(serialised);
  useEffect(() => {
    const id = setTimeout(() => setSettled(serialised), 300);
    return () => clearTimeout(id);
  }, [serialised]);
  const query = useQuery({
    queryKey: ["price", settled],
    queryFn: () => {
      const { path, query: params, body } = JSON.parse(settled as string) as DryRun;
      return api<{ estimate: E }>(path, { method: "POST", body, query: { ...params, dryRun: 1 } }).then((r) => r.estimate);
    },
    enabled: settled !== null,
    staleTime: 5 * 60_000,
    placeholderData: keepPreviousData,
    retry: false,
  });
  const checking = serialised !== null && (settled !== serialised || query.isPlaceholderData || query.isPending);
  return { estimate: request && !checking ? query.data : undefined, checking };
}

/** The price of a lookup in a project or a standalone tool. Null input: nothing to price yet. */
export function useLookupPrice(scopeId: string, name: string, input: object | null) {
  const target = lookupTarget(scopeId, name);
  return useDryRun<PriceRange>(input ? { ...target, body: input } : null);
}
