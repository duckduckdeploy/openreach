"use client";

import type { FirstSearches, WebsiteSummary } from "@openreach/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Plus, Sparkles } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { LocationPicker, type LocationChoice } from "@/components/location-picker";
import { Button, Card, EmptyState, ErrorNote, Field, Input, PageHeader, Spinner } from "@/components/ui";
import { api, dateOnly } from "@/lib/api";
import { type Project, useProjects } from "@/lib/hooks";
import { priceRange, type PriceRange, useDryRun } from "@/lib/price";

function NewProject({ onDone }: { onDone: () => void }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [location, setLocation] = useState<LocationChoice>({ code: 2840, name: "United States", country: "US" });
  const [website, setWebsite] = useState("");
  const [found, setFound] = useState<WebsiteSummary | null>(null);
  const [form, setForm] = useState({ name: "", domain: "", description: "", keywords: "", competitors: "" });
  const field = (name: keyof typeof form) => ({ value: form[name], onChange: (event: { target: { value: string } }) => setForm((all) => ({ ...all, [name]: event.target.value })) });
  const looksReal = /[^\s.]+\.[^\s.]{2,}/.test(website.trim());
  const price = useDryRun<PriceRange>(looksReal ? { path: "/projects/describe", body: { website: website.trim() } } : null);
  const describe = useMutation({
    mutationFn: () => api<WebsiteSummary & { costUsd: number }>("/projects/describe", { method: "POST", body: { website: website.trim() } }),
    onSuccess: (summary) => {
      setFound(summary);
      setForm({ name: summary.name, domain: summary.domain, description: summary.description, keywords: summary.keywords.join(", "), competitors: summary.competitors.join(", ") });
      void queryClient.invalidateQueries({ queryKey: ["balance"] });
    },
    onError: () => setForm((all) => ({ ...all, domain: all.domain || website.trim() })),
  });
  const create = useMutation({
    mutationFn: (body: { firstSearches?: FirstSearches; competitors?: string[]; name: string; domain?: string; description?: string; keywords?: string[]; locationCode: number; locationName: string; country?: string }) =>
      api<Project>("/projects", { method: "POST", body }),
    onSuccess: (project) => {
      void queryClient.invalidateQueries({ queryKey: ["projects"] });
      router.push(`/p/${project.id}`);
    },
  });

  return (
    <Card className="mb-6 p-4">
      <form
        className="mb-5 border-b border-line pb-5"
        onSubmit={(event) => {
          event.preventDefault();
          if (looksReal) describe.mutate();
        }}
      >
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-52 flex-1">
            <Field label="Start from your website">
              <Input value={website} onChange={(event) => setWebsite(event.target.value)} placeholder="acme.com" autoFocus maxLength={300} />
            </Field>
          </div>
          <Button type="submit" loading={describe.isPending} disabled={!looksReal || !price.estimate}>
            <Sparkles className="size-4" aria-hidden /> Fill in{price.estimate && ` · ${priceRange(price.estimate)}`}
          </Button>
        </div>
        <p className="mt-1.5 text-xs text-muted">Reads your homepage, fills in the form below and suggests first searches. Or fill it in yourself, for free.</p>
        <ErrorNote error={describe.error ?? null} />
        {found && !describe.isPending && (
          <p className="mt-2 text-[13px] text-muted" role="status">
            Filled in from {found.domain}. Check it, change what is wrong, then create the project.
          </p>
        )}
      </form>
      <form
        className="grid gap-4 sm:grid-cols-2"
        onSubmit={(event) => {
          event.preventDefault();
          const split = (text: string) => [...new Set(text.split(",").map((word) => word.trim()).filter(Boolean))];
          const domain = form.domain.trim();
          const description = form.description.trim();
          create.mutate({
            name: form.name,
            domain: domain || undefined,
            description: description || undefined,
            keywords: split(form.keywords),
            competitors: split(form.competitors),
            // Only while the form is still about the website they came from.
            firstSearches: found && domain === found.domain ? found.firstSearches : undefined,
            locationCode: location.code,
            locationName: location.name,
            // Several data sources take the country rather than the location code.
            country: location.country?.toLowerCase(),
          });
        }}
      >
        <Field label="Product name">
          <Input {...field("name")} required maxLength={120} placeholder="Acme" />
        </Field>
        <Field label="Website" hint="Optional.">
          <Input {...field("domain")} placeholder="acme.com" />
        </Field>
        <div className="sm:col-span-2">
          <Field label="What it does, and for whom" hint="Optional. A sentence or two; it helps judge which conversations are a fit.">
            <Input {...field("description")} maxLength={2000} placeholder="Scheduling and invoicing for plumbers and electricians" />
          </Field>
        </div>
        <div className="sm:col-span-2">
          <Field label="Niche and problem words" hint="Comma separated. They seed the searches for creators, leads and conversations.">
            <Input {...field("keywords")} placeholder="plumbing business software, plumber scheduling" />
          </Field>
        </div>
        <div className="sm:col-span-2">
          <Field label="Competitors" hint="Optional, comma separated. People unhappy with them are warm leads.">
            <Input {...field("competitors")} placeholder="Jobber, Housecall Pro" />
          </Field>
        </div>
        <div className="sm:col-span-2">
          <Field label="Market" hint="The country creators and businesses are searched in by default. You can change it per search.">
            <LocationPicker value={location} onChange={setLocation} countriesOnly />
          </Field>
        </div>
        <div className="flex items-center gap-2 sm:col-span-2">
          <Button type="submit" variant="primary" loading={create.isPending}>
            Create project
          </Button>
          <Button variant="ghost" onClick={onDone}>
            Cancel
          </Button>
        </div>
        <div className="sm:col-span-2">
          <ErrorNote error={create.error} />
        </div>
      </form>
    </Card>
  );
}

export default function ProjectsPage() {
  const projects = useProjects();
  const [creating, setCreating] = useState(false);

  return (
    <>
      <PageHeader
        title="Projects"
        description="One project per product. Saved creators, leads, brand monitors and conversations live inside a project."
        action={
          !creating && (
            <Button variant="primary" onClick={() => setCreating(true)}>
              <Plus className="size-4" aria-hidden /> New project
            </Button>
          )
        }
      />
      {creating && <NewProject onDone={() => setCreating(false)} />}
      {projects.isPending && <Spinner />}
      <ErrorNote error={projects.error} />
      {projects.data?.length === 0 && !creating && (
        <EmptyState title="No projects yet" action={<Button variant="primary" onClick={() => setCreating(true)}>Create your first project</Button>}>
          Start with the product you want to find customers for.
        </EmptyState>
      )}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {projects.data?.map((project) => (
          <Link key={project.id} href={`/p/${project.id}`} className="rounded-lg border border-line bg-surface p-4 transition-shadow hover:border-edge hover:shadow-card">
            <p className="truncate font-display text-base font-semibold">{project.name}</p>
            <p className="truncate font-mono text-xs text-muted">{project.domain ?? "no domain"}</p>
            <p className="mt-4 text-xs text-faint">
              {project.role === "owner" ? `${project.locationName} · created ${dateOnly(project.createdAt)}` : `Shared by ${project.sharedBy ?? "its owner"}${project.role === "view" ? " · view only" : ""}`}
            </p>
          </Link>
        ))}
      </div>
    </>
  );
}
