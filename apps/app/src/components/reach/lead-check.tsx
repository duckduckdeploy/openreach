"use client";

import type { CheckPart } from "@openreach/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Check, ConfirmDialog, isActive, Note, RunProgress, type RunStatus, useRunPoll } from "@/components/kit";
import { api, usd } from "@/lib/api";
import type { Project } from "@/lib/hooks";
import { type PriceRange, priceRange, useDryRun } from "@/lib/price";

type LeadCheckRun = { id: string; status: RunStatus; done: number; total: number; costUsd: number; stopping: boolean; warnings: string[]; error: string | null };

const PARTS: { id: CheckPart; label: string; hint: string }[] = [
  { id: "website", label: "Website", hint: "phone speed, search engine setup and contact details. $0.06 a lead" },
  { id: "screenshot", label: "Screenshot", hint: "the homepage as a phone shows it. $0.02 a lead" },
  { id: "reviews", label: "Reviews", hint: "what the latest 100 complain about, and whether they get answers. Up to $0.02 a lead" },
  { id: "ads", label: "Google ads", hint: "whether they already advertise. $0.01 a lead" },
  { id: "traffic", label: "Search traffic", hint: "about how many visitors Google sends them. $0.02 a lead" },
];

const latestKey = (projectId: string) => ["lead-check-latest", projectId];

/** Picks what to check, shows the price, then starts it. */
export function CheckDialog({ project, ids, open, onClose }: { project: Project; ids: string[]; open: boolean; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [parts, setParts] = useState<CheckPart[]>(["website", "screenshot", "reviews"]);
  const path = `/projects/${project.id}/lead-checks`;
  const body = { ids: ids.slice(0, 100), parts };
  const price = useDryRun<PriceRange>(open && parts.length && ids.length ? { path, body } : null);
  const nothing = price.estimate?.max === 0;
  const start = useMutation({
    // Never more than the price on the button.
    mutationFn: () => api(path, { method: "POST", body, query: { maxCostUsd: price.estimate?.max || undefined } }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: latestKey(project.id) });
      onClose();
    },
  });
  const ready = Boolean(price.estimate) && !nothing;
  return (
    <ConfirmDialog
      open={open}
      onClose={onClose}
      title={`Check ${Math.min(100, ids.length)} ${ids.length === 1 ? "lead" : "leads"}`}
      confirmLabel={ready && price.estimate ? `Check · ${priceRange(price.estimate)}` : nothing ? "Nothing to check" : "Check"}
      confirmDisabled={!ready}
      pending={start.isPending}
      error={start.error}
      onConfirm={() => start.mutate()}
    >
      <p>Finds reasons to contact them and scores each lead.</p>
      <div className="space-y-2 text-ink">
        {PARTS.map((part) => (
          <Check key={part.id} checked={parts.includes(part.id)} onChange={(on) => setParts((all) => (on ? [...all, part.id] : all.filter((id) => id !== part.id)))}>
            {part.label}: <span className="text-muted">{part.hint}</span>
          </Check>
        ))}
      </div>
      <p>Leads without a website or reviews skip those parts, and anything checked in the last 30 days is free.{ids.length > 100 ? " The first 100 selected are checked." : ""}</p>
    </ConfirmDialog>
  );
}

/** The project's check while it runs, and what went wrong if something did. */
export function CheckProgress({ project, onDone }: { project: Project; onDone: () => void }) {
  const queryClient = useQueryClient();
  const latest = useQuery({ queryKey: latestKey(project.id), queryFn: () => api<LeadCheckRun | null>(`/projects/${project.id}/lead-checks/latest`) });
  const listed = latest.data && isActive(latest.data.status) ? latest.data : null;
  const [finished, setFinished] = useState<LeadCheckRun | null>(null);
  const poll = useRunPoll<LeadCheckRun>(
    ["lead-check", listed?.id],
    listed ? `/lead-checks/${listed.id}` : null,
    (run) => {
      setFinished(run);
      void queryClient.invalidateQueries({ queryKey: latestKey(project.id) });
      // The check spent money and may have found emails, so prices and the balance changed.
      for (const queryKey of [["balance"], ["price"]]) void queryClient.invalidateQueries({ queryKey });
      onDone();
    },
    true,
  );
  const cancel = useMutation({ mutationFn: (id: string) => api(`/lead-checks/${id}/cancel`, { method: "POST" }), onSuccess: () => poll.refetch() });
  const run = listed ? (poll.data ?? listed) : null;
  if (run && isActive(run.status)) {
    return <RunProgress title={run.stopping ? "Stopping once the calls under way are stored" : "Checking leads"} status={run.status} done={run.done} total={run.total} unit="leads" onCancel={() => cancel.mutate(run.id)} cancelling={cancel.isPending || run.stopping} cancelError={cancel.error} />;
  }
  if (!finished) return null;
  const problems = finished.error ? [finished.error] : finished.warnings;
  return (
    <div className="mb-4">
      <Note tone={problems.length ? "warn" : "neutral"}>
        {finished.status === "cancelled" ? "Check cancelled." : finished.status === "failed" ? "The check stopped." : "Check finished."} {finished.done} of {finished.total} leads, {usd(finished.costUsd)} spent.
        {problems.length > 0 && ` ${problems.slice(0, 3).join(" ")}${problems.length > 3 ? ` And ${problems.length - 3} more.` : ""}`}
      </Note>
    </div>
  );
}
