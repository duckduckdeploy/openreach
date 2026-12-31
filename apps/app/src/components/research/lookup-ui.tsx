"use client";

import { Download, RefreshCw } from "lucide-react";
import { type ReactNode, useState } from "react";
import { Button, ErrorNote } from "@/components/ui";
import { dateTime, num } from "@/lib/api";
import { downloadCsv, type LookupQuery } from "@/lib/lookup";
import { type PriceRange, priceRange } from "@/lib/price";

/**
 * When a whole view was fetched, with one refresh for all its lookups. A view is
 * one search: its lookups run together and are refreshed together. `refresh` narrows what
 * Refresh pays for, when some lookups follow from others: metrics keyed by a SERP's URLs are
 * left out, as the fresh SERP gives them their new input and they load from there.
 */
export function ViewMeta({ lookups, refresh = lookups, label }: { lookups: LookupQuery<unknown>[]; refresh?: LookupQuery<unknown>[]; label?: ReactNode }) {
  const done = lookups.filter((lookup) => lookup.result);
  if (!done.length) return null;
  const fetched = done.map((lookup) => lookup.result?.fetchedAt ?? "").sort().at(-1);
  const prices = refresh.flatMap((lookup) => (lookup.result ? [lookup.result.estimate] : []));
  const price: PriceRange = { min: prices.reduce((sum, p) => sum + p.min, 0), max: prices.some((p) => p.max == null) ? null : prices.reduce((sum, p) => sum + (p.max ?? 0), 0) };
  const refreshing = refresh.some((lookup) => lookup.refreshing);
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <p className="min-w-0 text-[13px] text-muted">
        {label && <>{label} · </>}
        fetched {dateTime(fetched)}
      </p>
      <Button size="sm" variant="ghost" loading={refreshing} onClick={() => void Promise.all(refresh.map((lookup) => lookup.refresh()))}>
        {!refreshing && <RefreshCw className="size-3.5" aria-hidden />} Refresh · {priceRange(price)}
      </Button>
    </div>
  );
}

/** What stands between a view and its results: errors, each once, and the price of a view opened from a link. */
export function ViewStatus({ lookups }: { lookups: LookupQuery<unknown>[] }) {
  const errors = lookups.map((lookup) => lookup.error).filter(Boolean);
  const offers = lookups.filter((lookup) => lookup.offer && !lookup.error);
  if (!errors.length && !offers.length) return null;
  return (
    <div className="mb-6 space-y-2">
      {offers.map((lookup, index) => (
        <div key={index} className="rounded-xl border border-line bg-surface px-4 py-10 text-center shadow-card">
          <p className="font-display text-base font-semibold">No saved results for this search</p>
          <p className="mx-auto mt-1 mb-4 max-w-md text-sm text-muted">Opening a link never spends your credits. Run it to get fresh results.</p>
          <Button variant="primary" onClick={() => lookup.pay()}>
            Run search · {priceRange(lookup.offer as PriceRange)}
          </Button>
        </div>
      ))}
      {errors.map((error, index) => (
        <ErrorNote key={index} error={error} />
      ))}
    </div>
  );
}

/** Shown where results will appear: nothing is fetched until the user runs the lookup. */
export function RunPrompt({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="px-4 py-10 text-center">
      <p className="font-display text-base font-semibold">{title}</p>
      <p className="mx-auto mt-1 max-w-md text-sm text-muted">{children}</p>
    </div>
  );
}

/** Shown under a list that has more rows than are loaded. */
export function MoreRows({ shown, total, loading, onMore }: { shown: number; total: number; loading: boolean; onMore: () => void }) {
  if (shown >= total) return null;
  return (
    <div className="flex flex-wrap items-center justify-center gap-3 border-t border-line px-4 py-3 text-[13px] text-muted">
      Showing {num(shown)} of {num(total)}. Export includes them all.
      <Button size="sm" loading={loading} onClick={onMore}>
        Load more
      </Button>
    </div>
  );
}

export function ExportButton({ filename, rows, label = "Export CSV" }: { filename: string; rows: () => Record<string, unknown>[] | Promise<Record<string, unknown>[]>; label?: string }) {
  const [state, setState] = useState<"idle" | "loading" | "failed">("idle");
  async function save() {
    setState("loading");
    try {
      downloadCsv(filename, await rows());
      setState("idle");
    } catch {
      setState("failed");
    }
  }
  return (
    <Button size="sm" loading={state === "loading"} onClick={() => void save()}>
      <Download className="size-3.5" aria-hidden /> {state === "failed" ? "Export failed, try again" : label}
    </Button>
  );
}
