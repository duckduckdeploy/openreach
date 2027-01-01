"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, X } from "lucide-react";
import Link from "next/link";
import { Button, Card, CardHeader, ErrorNote } from "@/components/ui";
import { api } from "@/lib/api";
import type { Project } from "@/lib/hooks";
import { starterMonitor } from "./monitors";
import { type MonitorEstimate, priceRange, type PriceRange, useDryRun, useLookupPrice } from "@/lib/price";

function Row({ href, title, text, price, checking }: { href: string; title: string; text: string; price: PriceRange | undefined; checking: boolean }) {
  return (
    <li>
      <Link href={href} className="group flex items-center justify-between gap-4 px-4 py-3 hover:bg-sunken">
        <span className="min-w-0">
          <span className="block text-sm font-medium">{title}</span>
          <span className="block text-[13px] text-muted">{text}</span>
        </span>
        <span className="flex shrink-0 items-center gap-2 font-mono text-[13px] text-muted">
          {checking ? "…" : price ? priceRange(price) : ""}
          <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" aria-hidden />
        </span>
      </Link>
    </li>
  );
}

/** Up to three places to start, read from the product's website. A row opens the search filled in; nothing is paid until its button is pressed. */
export function FirstSearches({ project }: { project: Project }) {
  const queryClient = useQueryClient();
  const first = project.firstSearches;
  const country = { country: project.country, language: project.language };
  const problem = first?.conversations[0];
  const people = useDryRun<MonitorEstimate>(problem ? { path: `/projects/${project.id}/monitors`, body: starterMonitor(problem) } : null);
  const leads = useLookupPrice(project.id, "find_leads", first?.leads ? { query: first.leads.query, location: first.leads.place ?? undefined, pages: 1, ...country } : null);
  const creators = useLookupPrice(project.id, "find_creators", first?.creators ? { platform: "youtube", query: first.creators } : null);
  const dismiss = useMutation({
    mutationFn: () => api<Project>(`/projects/${project.id}`, { method: "PATCH", body: { firstSearches: null } }),
    onSuccess: (updated) => queryClient.setQueryData(["project", project.id], updated),
  });
  if (!first || (!problem && !first.leads && !first.creators)) return null;
  const p = `/p/${project.id}`;
  return (
    <Card className="mb-6">
      <CardHeader
        title="Good first searches"
        description="Suggested from your website. Each opens filled in, and you start it there."
        action={
          <Button edits size="sm" variant="ghost" loading={dismiss.isPending} onClick={() => dismiss.mutate()}>
            <X className="size-3.5" aria-hidden /> Hide
          </Button>
        }
      />
      <ErrorNote error={dismiss.error} />
      <ul className="divide-y divide-line">
        {problem && (
          <Row href={`${p}/conversations?new=1&q=${encodeURIComponent(problem)}`} title="People asking for what you sell" text={`“${problem}” on Reddit, Quora and Hacker News`} price={people.estimate?.run} checking={people.checking} />
        )}
        {first.leads && (
          <Row
            href={`${p}/leads?tab=quick&q=${encodeURIComponent(first.leads.query)}${first.leads.place ? `&where=${encodeURIComponent(first.leads.place)}` : ""}`}
            title="Businesses to contact"
            text={`“${first.leads.query}”${first.leads.place ? ` in ${first.leads.place}` : ", add a town to narrow it down"}`}
            price={leads.estimate}
            checking={leads.checking}
          />
        )}
        {first.creators && <Row href={`${p}/creators?tab=find&q=${encodeURIComponent(first.creators)}`} title="Creators your customers watch" text={`YouTube channels about “${first.creators}”`} price={creators.estimate} checking={creators.checking} />}
      </ul>
    </Card>
  );
}
