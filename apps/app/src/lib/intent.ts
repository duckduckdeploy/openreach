import { useSyncExternalStore } from "react";

/**
 * The search the user just asked for by pressing its button, as "path?query". A page opened from a
 * link shows the same URL without anyone having agreed to pay for it, so only this one may spend.
 * Kept in memory on purpose: a reload or a shared link starts without it.
 */
let asked: string | null = null;
const listeners = new Set<() => void>();

const change = (next: string | null) => {
  asked = next;
  for (const listener of listeners) listener();
};

export const askFor = (view: string) => change(view);

/** Whether this view was asked for; using it up, so that it pays once. */
export function takeAsked(view: string) {
  if (asked !== view) return false;
  change(null);
  return true;
}

export const useAsked = (view: string) =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => asked === view,
    () => false,
  );
