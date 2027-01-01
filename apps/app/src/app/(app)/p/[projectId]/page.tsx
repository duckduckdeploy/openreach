"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, AtSign, CalendarClock, FileText, Hash, MapPin, MessageCircleQuestion, Sparkles, Star, Users } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { FirstSearches } from "@/components/reach/first-searches";
import { useFollowUps } from "@/components/reach/follow-ups";
import { LeaveProject, People } from "@/components/reach/people";
import { ProjectPage } from "@/components/reach/project-page";
import { Button, Card, CardHeader, ErrorNote, Field, Input, PageHeader, Stat, Textarea } from "@/components/ui";
import { api, num, usd } from "@/lib/api";
import { localDay } from "@/lib/dates";
import type { Project } from "@/lib/hooks";

const split = (text: string) => [...new Set(text.split(",").map((t) => t.trim()).filter(Boolean))];

function About({ project }: { project: Project }) {
  const queryClient = useQueryClient();
  const [description, setDescription] = useState(project.description ?? "");
  const [keywords, setKeywords] = useState((project.keywords ?? []).join(", "));
  const [competitors, setCompetitors] = useState((project.competitors ?? []).join(", "));
  const save = useMutation({
    mutationFn: () => api<Project>(`/projects/${project.id}`, { method: "PATCH", body: { description: description.trim() || null, keywords: split(keywords), competitors: split(competitors) } }),
    onSuccess: (updated) => queryClient.setQueryData(["project", project.id], { ...project, ...updated }),
  });
  const changed = description !== (project.description ?? "") || keywords !== (project.keywords ?? []).join(", ") || competitors !== (project.competitors ?? []).join(", ");
  return (
    <Card>
      <CardHeader title="About the product" description="Searches start from these: the niche words for creators and leads, the problems for conversations, the competitors for people unhappy with them." />
      <form
        className="grid gap-4 p-4 lg:grid-cols-3"
        onSubmit={(event) => {
          event.preventDefault();
          save.mutate();
        }}
      >
        <div className="lg:col-span-3">
          <Field label="What it does, and for whom" hint="A sentence or two. The AI check reads it to judge whether a post is a fit.">
            <Textarea value={description} onChange={(event) => setDescription(event.target.value)} rows={3} maxLength={2000} placeholder="A CRM for plumbers and electricians that books jobs and sends invoices." />
          </Field>
        </div>
        <Field label="Niche and problem words" hint="Comma separated, e.g. home espresso, crm for small business">
          <Input value={keywords} onChange={(event) => setKeywords(event.target.value)} />
        </Field>
        <Field label="Competitors" hint="Comma separated, e.g. HubSpot, Pipedrive">
          <Input value={competitors} onChange={(event) => setCompetitors(event.target.value)} />
        </Field>
        <div className="flex items-end gap-2">
          <Button type="submit" variant="primary" loading={save.isPending} disabled={!changed}>
            Save
          </Button>
          <ErrorNote error={save.error} />
        </div>
      </form>
    </Card>
  );
}

/** What drafts are written from, besides the facts about each business. */
function Messages({ project }: { project: Project }) {
  const queryClient = useQueryClient();
  const saved = project.outreach ?? {};
  const [sender, setSender] = useState(saved.sender ?? "");
  const [offer, setOffer] = useState(saved.offer ?? "");
  const [tone, setTone] = useState(saved.tone ?? "");
  const save = useMutation({
    mutationFn: () => api<Project>(`/projects/${project.id}`, { method: "PATCH", body: { outreach: { sender: sender.trim() || undefined, offer: offer.trim() || undefined, tone: tone.trim() || undefined } } }),
    onSuccess: (updated) => queryClient.setQueryData(["project", project.id], { ...project, ...updated }),
  });
  const changed = sender !== (saved.sender ?? "") || offer !== (saved.offer ?? "") || tone !== (saved.tone ?? "");
  return (
    <div id="messages" className="scroll-mt-6">
      <Card>
        <CardHeader title="Your messages" description="Drafts for leads are written as you, with your offer and in your tone. You edit and send them yourself." />
        <form
          className="grid gap-4 p-4 lg:grid-cols-2"
          onSubmit={(event) => {
            event.preventDefault();
            save.mutate();
          }}
        >
          <Field label="Who they come from" hint="Your name and business, e.g. Ana from Pixel & Co">
            <Input value={sender} onChange={(event) => setSender(event.target.value)} maxLength={200} />
          </Field>
          <Field label="Tone" hint="e.g. warm and informal, or short and to the point">
            <Input value={tone} onChange={(event) => setTone(event.target.value)} maxLength={300} />
          </Field>
          <div className="lg:col-span-2">
            <Field label="What you offer these businesses" hint="Left empty, drafts use the description above.">
              <Textarea value={offer} onChange={(event) => setOffer(event.target.value)} rows={2} maxLength={1000} placeholder="Websites for trades that load fast and take bookings, from $900." />
            </Field>
          </div>
          <div className="flex items-end gap-2">
            <Button type="submit" variant="primary" loading={save.isPending} disabled={!changed}>
              Save
            </Button>
            <ErrorNote error={save.error} />
          </div>
        </form>
      </Card>
    </div>
  );
}

/** A ceiling for this project alone, so one client's work cannot use up another's budget. */
function SpendingLimit({ project }: { project: Project }) {
  const queryClient = useQueryClient();
  const spend = useQuery({ queryKey: ["project-spend", project.id], queryFn: () => api<{ monthUsd: number }>(`/projects/${project.id}/spend`) });
  const [value, setValue] = useState(project.monthlyLimitUsd?.toString() ?? "");
  const save = useMutation({
    mutationFn: () => api<Project>(`/projects/${project.id}/limit`, { method: "PUT", body: { monthlyLimitUsd: value.trim() ? Number(value) : null } }),
    onSuccess: (updated) => queryClient.setQueryData(["project", project.id], { ...project, ...updated }),
  });
  return (
    <div id="limit" className="scroll-mt-6">
      <Card>
        <CardHeader title="Monthly spending limit" description="For this project only. Paid searches and checks here stop once it is reached. Your account's own limit, in Settings, still applies." />
        <form
          className="flex flex-wrap items-end gap-3 p-4"
          onSubmit={(event) => {
            event.preventDefault();
            save.mutate();
          }}
        >
          <div className="w-40">
            <Field label="Limit (USD)">
              <Input value={value} onChange={(event) => setValue(event.target.value)} type="number" min="0.01" step="0.01" placeholder="No limit" />
            </Field>
          </div>
          <Button type="submit" loading={save.isPending} disabled={value === (project.monthlyLimitUsd?.toString() ?? "")}>
            Save
          </Button>
          {spend.data && <p className="pb-2 text-[13px] text-muted">{usd(spend.data.monthUsd)} spent on this project this month.</p>}
          <ErrorNote error={save.error ?? spend.error} />
        </form>
      </Card>
    </div>
  );
}

function useTotal(path: string, query: Record<string, string | number> = {}) {
  return useQuery({ queryKey: ["total", path, query], queryFn: () => api<{ total: number }>(path, { query: { ...query, limit: 1 } }).then((r) => r.total) });
}

function Overview({ project }: { project: Project }) {
  const base = `/projects/${project.id}`;
  const creators = useTotal(`${base}/creators`);
  const contacted = useTotal(`${base}/creators`, { status: "contacted" });
  const leads = useTotal(`${base}/leads`);
  const mentions = useTotal(`${base}/mentions`, { kind: "brand", status: "new" });
  const conversations = useTotal(`${base}/mentions`, { kind: "topic", status: "new" });
  const due = useFollowUps(project, localDay());
  const p = `/p/${project.id}`;
  const keyword = project.keywords?.[0] ?? "";

  const areas = [
    { href: `${p}/creators?tab=find${keyword ? `&q=${encodeURIComponent(keyword)}` : ""}`, icon: Users, title: "Find influencers", text: "Creators on YouTube, TikTok, Instagram and X who reach your audience." },
    { href: `${p}/leads`, icon: MapPin, title: "Build a lead list", text: "Businesses on Google Maps that fit your pitch, across whole cities." },
    { href: `${p}/follow-ups`, icon: CalendarClock, title: "Follow up", text: "Everyone you planned to contact today, with what was said before." },
    { href: `${p}/reviews`, icon: Star, title: "Watch your reviews", text: "New Google reviews of your business and your competitors, with replies drafted for you." },
    { href: `${p}/ai-answers`, icon: Sparkles, title: "Ask the AI assistants", text: "Whether ChatGPT, Gemini and Google's AI Mode name you, and which pages they cite." },
    { href: `${p}/reports`, icon: FileText, title: "Report to a client", text: "A month's results as a private link or a PDF, with your logo on it." },
    { href: `${p}/mentions`, icon: AtSign, title: "Monitor your brand", text: "Every new mention across Reddit, Hacker News, GitHub, review sites and more." },
    { href: `${p}/conversations`, icon: MessageCircleQuestion, title: "Find customers", text: "People asking for what you sell, ranked by how ready they are to buy." },
    { href: `${p}/communities`, icon: Hash, title: "Pick your communities", text: "The subreddits and forums where your audience asks for help." },
  ];

  return (
    <>
      <PageHeader title={project.name} description={project.description || project.domain || undefined} action={project.role !== "owner" && <LeaveProject project={project} />} />
      <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <Stat label="Creators saved" value={num(creators.data)} sub={contacted.data ? `${num(contacted.data)} contacted` : undefined} />
        <Stat label="Leads" value={num(leads.data)} />
        <Stat label="Follow-ups due" value={num(due.data?.total)} />
        <Stat label="New mentions" value={num(mentions.data)} />
        <Stat label="New conversations" value={num(conversations.data)} />
        <Stat label="Market" value={project.country.toUpperCase()} sub={project.locationName} />
      </div>
      {project.role !== "view" && <FirstSearches project={project} />}
      <div className="space-y-6">
        {project.role !== "view" && <About key={project.id} project={project} />}
        {project.role !== "view" && <Messages key={`${project.id}-messages`} project={project} />}
        {project.role === "owner" && <People key={`${project.id}-people`} project={project} />}
        {project.role === "owner" && <SpendingLimit key={`${project.id}-limit`} project={project} />}
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {areas.map((area) => (
            <li key={area.href}>
              <Link href={area.href} className="group flex h-full flex-col rounded-lg border border-line bg-surface p-4 transition-colors hover:border-faint">
                <span className="mb-3 grid size-9 place-items-center rounded-md bg-accent-soft text-accent-text">
                  <area.icon className="size-4.5" aria-hidden />
                </span>
                <span className="flex items-center justify-between gap-2 font-display text-base font-semibold">
                  {area.title}
                  <ArrowRight className="size-4 text-muted transition-transform group-hover:translate-x-0.5 group-hover:text-ink" aria-hidden />
                </span>
                <span className="mt-1 text-[13px] text-muted">{area.text}</span>
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </>
  );
}

export default function ProjectOverview() {
  return <ProjectPage>{(project) => <Overview project={project} />}</ProjectPage>;
}
