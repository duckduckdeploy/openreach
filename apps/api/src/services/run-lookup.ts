import { AppError, notFound, parse } from "../lib/errors";
import { cached, freeResult, getYep } from "../lib/yep";
import { type Estimate, lookupByName, type Market } from "./lookups";

export type LookupOptions = { refresh?: boolean; dryRun?: boolean; cachedOnly?: boolean; maxCostUsd?: number; byMember?: boolean };

/**
 * Refuses a lookup whose worst-case price is above the ceiling. Lookups with no upper price
 * (token-priced AI) are refused only when their minimum is above it; they receive the ceiling
 * in `run` and stop calling once it would be crossed.
 */
export function assertWithinCeiling(estimate: Estimate, maxCostUsd: number | undefined) {
  if (maxCostUsd == null) return;
  const worst = estimate.max ?? estimate.min;
  if (worst > maxCostUsd) {
    const amount = estimate.max == null ? `at least $${worst.toFixed(2)}` : `up to $${worst.toFixed(2)}`;
    throw new AppError(
      400,
      "cost_ceiling_exceeded",
      `This would cost ${amount}, above the $${maxCostUsd.toFixed(2)} ceiling. Raise max_cost_usd or reduce the request.`,
      { estimate },
    );
  }
}

export async function runLookup(userId: string, project: Market, name: string, rawInput: unknown, options: LookupOptions = {}) {
  const lookup = lookupByName.get(name);
  if (!lookup) throw notFound(`Lookup "${name}"`);
  const input = parse(lookup.input, rawInput ?? {});
  const estimate = lookup.estimate(input, project);
  if (options.dryRun) return { name, estimate, dryRun: true as const };

  // The project's market is part of the cache key because it fills in omitted location fields.
  // Results are kept per account, so someone the project is shared with gets their own for this project: the account's
  // others would show them what its owner looked up elsewhere.
  const cacheParams = { input, market: [project.locationCode, project.country, project.language], ...(options.byMember ? { project: project.id } : {}), ...(lookup.aboutProject ? { about: [project.name, project.domain] } : {}) };
  // Free lookups have nothing to ask about, so they run either way.
  if (options.cachedOnly && estimate.max !== 0) {
    const free = await freeResult(userId, name, cacheParams);
    return free ? { name, estimate, ...free } : { name, estimate, notCached: true as const };
  }
  const result = await cached(userId, name, cacheParams, lookup.ttl, options.refresh ?? false, async () => {
    // Checked only when the lookup is about to pay: a cached answer is free under any ceiling.
    assertWithinCeiling(estimate, options.maxCostUsd);
    const yep = await getYep({ userId, projectId: project.id, feature: lookup.feature });
    return lookup.run(yep, input, project, { userId, maxCostUsd: estimate.max == null ? options.maxCostUsd : undefined });
  });
  return { name, estimate, ...result };
}
