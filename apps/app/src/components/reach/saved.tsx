"use client";

import { type Creator, type Lead, PIPELINE, PIPELINE_LABELS, PLATFORM_IDS, PLATFORMS, type PipelineStatus } from "@openreach/shared";
import { keepPreviousData, useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Mail, RefreshCw, SearchCheck, StickyNote, Trash2, Users } from "lucide-react";
import { useState } from "react";
import { ConfirmDialog } from "@/components/kit";
import { type Column, DataTable } from "@/components/research/data-table";
import { ExportButton, MoreRows } from "@/components/research/lookup-ui";
import { Button, Card, CardHeader, EmptyState, ErrorNote, Input, Select, Spinner, useCanEdit } from "@/components/ui";
import { api } from "@/lib/api";
import type { Project } from "@/lib/hooks";
import { fetchAll, inChunks } from "@/lib/pages";
import { type PriceRange, priceRange, useDryRun } from "@/lib/price";
import { StatusSelect } from "./bits";
import { useConnections } from "./connections";
import { creatorColumns, creatorCsv } from "./creators";
import { CheckDialog, CheckProgress } from "./lead-check";
import { leadColumns, leadCsv } from "./leads";
import { DueDay, type LeadRow, NextContact, type Patch, PersonPanel, type Row, Score, tagList } from "./person";

function useSavedList<T, R extends Row<T> = Row<T>>(project: Project, kind: "creators" | "leads", query: Record<string, string | undefined>) {
  const queryClient = useQueryClient();
  const path = `/projects/${project.id}/${kind}`;
  const list = useInfiniteQuery({
    queryKey: [kind, project.id, query],
    queryFn: ({ pageParam }) => api<{ total: number } & Record<string, Row<T>[] | number>>(path, { query: { ...query, limit: 1000, offset: pageParam } }),
    initialPageParam: 0,
    getNextPageParam: (last, pages) => {
      const loaded = pages.reduce((sum, page) => sum + (page[kind] as Row<T>[]).length, 0);
      return (last[kind] as Row<T>[]).length && loaded < last.total ? loaded : undefined;
    },
    placeholderData: keepPreviousData,
  });
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["follow-ups", project.id] });
    return queryClient.invalidateQueries({ queryKey: [kind, project.id] });
  };
  const patch = useMutation({
    mutationFn: ({ id, body }: { id: string; body: Patch }) => api(`/projects/${project.id}/${kind}/${id}`, { method: "PATCH", body }),
    onSuccess: refresh,
  });
  const bulk = useMutation({
    mutationFn: (body: { ids: string[]; status?: PipelineStatus; addTags?: string[]; nextContactOn?: string | null }) => inChunks(body.ids, (ids) => api(`${path}/bulk`, { method: "POST", body: { ...body, ids } })),
    onSuccess: refresh,
  });
  const remove = useMutation({
    mutationFn: (all: string[]) => inChunks(all, (ids) => api(`${path}/delete`, { method: "POST", body: { ids } })),
    onSuccess: refresh,
  });
  const rows = list.data?.pages.flatMap((page) => page[kind] as unknown as R[]) ?? [];
  return { list, rows, total: list.data?.pages[0]?.total ?? 0, all: () => fetchAll<R>(path, kind, query), patch, bulk, remove, refresh };
}

function BulkBar({ count, onStatus, onNext, onTag, onDelete, pending, children }: { count: number; onStatus: (status: PipelineStatus) => void; onNext: (day: string | null) => void; onTag: (tags: string[]) => void; onDelete: () => void; pending: boolean; children?: React.ReactNode }) {
  const [tag, setTag] = useState("");
  const [dating, setDating] = useState(false);
  const canEdit = useCanEdit();
  if (!count || !canEdit) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-line bg-accent-soft/40 px-4 py-2 text-[13px]">
      <span className="font-medium">{count} selected</span>
      <Select value="" onChange={(event) => event.target.value && onStatus(event.target.value as PipelineStatus)} aria-label="Set status" className="h-8 w-36 text-[13px]" disabled={pending}>
        <option value="">Set status…</option>
        {PIPELINE.map((status) => (
          <option key={status} value={status}>
            {PIPELINE_LABELS[status]}
          </option>
        ))}
      </Select>
      <form
        className="flex items-center gap-1"
        onSubmit={(event) => {
          event.preventDefault();
          if (tagList(tag).length) onTag(tagList(tag));
          setTag("");
        }}
      >
        <Input value={tag} onChange={(event) => setTag(event.target.value)} placeholder="Add tag" aria-label="Add tag" className="h-8 w-28 text-[13px]" />
      </form>
      {dating ? (
        <NextContact
          value={null}
          onChange={(day) => {
            onNext(day);
            setDating(false);
          }}
        />
      ) : (
        <Button size="sm" variant="ghost" onClick={() => setDating(true)} disabled={pending}>
          Set next contact
        </Button>
      )}
      {children}
      <Button size="sm" variant="danger" onClick={onDelete}>
        <Trash2 className="size-3.5" aria-hidden /> Remove
      </Button>
    </div>
  );
}

function ListFilters({ status, onStatus, search, onSearch, extra }: { status: string; onStatus: (value: string) => void; search: string; onSearch: (value: string) => void; extra?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Input value={search} onChange={(event) => onSearch(event.target.value)} placeholder="Search name, notes" aria-label="Search the list" className="h-8 w-48 text-[13px]" />
      <Select value={status} onChange={(event) => onStatus(event.target.value)} aria-label="Status" className="h-8 w-36 text-[13px]">
        <option value="">Any status</option>
        {PIPELINE.map((s) => (
          <option key={s} value={s}>
            {PIPELINE_LABELS[s]}
          </option>
        ))}
      </Select>
      {extra}
    </div>
  );
}

const NotesHint = () => (useCanEdit() ? "Add notes" : "Details");

function workColumns<T>(onStatus: (row: Row<T>, status: PipelineStatus) => void, onNotes: (row: Row<T>) => void): Column<Row<T>>[] {
  return [
    { key: "status", header: "Status", sortValue: (r) => PIPELINE.indexOf(r.status), render: (r) => <StatusSelect value={r.status} onChange={(status) => onStatus(r, status)} label="Outreach status" /> },
    {
      key: "next",
      header: "Next contact",
      sortValue: (r) => r.nextContactOn,
      firstOrder: "asc",
      render: (r) => (
        <button type="button" onClick={() => onNotes(r)} className="hover:underline" aria-label={`Next contact: ${r.nextContactOn ?? "not set"}`}>
          <DueDay day={r.nextContactOn} />
        </button>
      ),
    },
    {
      key: "notes",
      header: "Notes",
      render: (r) => (
        <button type="button" onClick={() => onNotes(r)} className="flex max-w-56 items-center gap-1.5 text-left text-[13px] text-muted hover:text-ink">
          <StickyNote className="size-3.5 shrink-0" aria-hidden />
          <span className="truncate">{r.notes || (r.tags.length ? r.tags.map((t) => `#${t}`).join(" ") : <NotesHint />)}</span>
        </button>
      ),
    },
  ];
}

/** Creators saved to a project, with where outreach stands. */
export function SavedCreators({ project }: { project: Project }) {
  const [status, setStatus] = useState("");
  const [platform, setPlatform] = useState("");
  const [search, setSearch] = useState("");
  const saved = useSavedList<Creator>(project, "creators", { status: status || undefined, platform: platform || undefined, q: search || undefined });
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [notesFor, setNotesFor] = useState<Row<Creator> | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const analyse = useMutation({
    mutationFn: (ids: string[]) => api<{ analysed: number; failed: { handle: string }[] }>(`/projects/${project.id}/creators/analyse`, { method: "POST", body: { ids } }),
    onSuccess: saved.refresh,
  });

  // Only rows on screen: a selection hidden by a filter must not be changed or removed.
  const ids = saved.rows.filter((r) => selected.has(r.id)).map((r) => r.id);
  const analysePrice = useDryRun<PriceRange>(ids.length ? { path: `/projects/${project.id}/creators/analyse`, body: { ids: ids.slice(0, 25) } } : null);
  const merged = saved.rows.map((r) => ({ ...r.data, _row: r }));
  const columns: Column<(typeof merged)[number]>[] = [
    ...creatorColumns().map((c) => c as unknown as Column<(typeof merged)[number]>),
    ...workColumns<Creator>(
      (row, s) => saved.patch.mutate({ id: row.id, body: { status: s } }),
      (row) => setNotesFor(row),
    ).map((c) => ({ ...c, render: (r: (typeof merged)[number]) => c.render(r._row), sortValue: c.sortValue ? (r: (typeof merged)[number]) => c.sortValue!(r._row) : undefined })),
  ];

  return (
    <Card>
      <CardHeader
        title={`${saved.total} saved creators`}
        action={
          <div className="flex flex-wrap items-center gap-2">
            <ListFilters
              status={status}
              onStatus={setStatus}
              search={search}
              onSearch={setSearch}
              extra={
                <Select value={platform} onChange={(event) => setPlatform(event.target.value)} aria-label="Platform" className="h-8 w-32 text-[13px]">
                  <option value="">All platforms</option>
                  {PLATFORM_IDS.map((p) => (
                    <option key={p} value={p}>
                      {PLATFORMS[p]}
                    </option>
                  ))}
                </Select>
              }
            />
            <ExportButton filename={`${project.name}-creators.csv`} rows={async () => (await saved.all()).map((r) => ({ ...creatorCsv([r.data])[0], status: PIPELINE_LABELS[r.status], next_contact: r.nextContactOn, last_contacted: r.lastContactedOn, notes: r.notes, tags: r.tags.join("; ") }))} />
          </div>
        }
      />
      <BulkBar
        count={ids.length}
        pending={saved.bulk.isPending}
        onStatus={(s) => saved.bulk.mutate({ ids, status: s })}
        onNext={(day) => saved.bulk.mutate({ ids, nextContactOn: day })}
        onTag={(tags) => saved.bulk.mutate({ ids, addTags: tags })}
        onDelete={() => setConfirmDelete(true)}
      >
        <Button size="sm" loading={analyse.isPending} onClick={() => analyse.mutate(ids.slice(0, 25))} title="Fresh followers, views, engagement and contacts">
          <RefreshCw className="size-3.5" aria-hidden /> Re-analyse {Math.min(25, ids.length)}
          {analysePrice.estimate && ` · ${priceRange(analysePrice.estimate)}`}
        </Button>
      </BulkBar>
      <ErrorNote error={saved.list.error ?? saved.patch.error ?? saved.bulk.error ?? analyse.error} />
      {saved.list.isPending ? (
        <Spinner />
      ) : saved.total === 0 && !status && !platform && !search ? (
        <div className="p-4">
          <EmptyState title="No creators saved yet">Find creators for your niche and save the ones worth contacting. Their status, notes and tags live here.</EmptyState>
        </div>
      ) : (
        <DataTable
          rows={merged}
          columns={columns}
          rowKey={(r) => r._row.id}
          caption="Saved creators"
          selection={{ selected, onChange: setSelected, label: (r) => r.handle }}
          empty="No saved creators match."
        />
      )}
      <MoreRows shown={saved.rows.length} total={saved.total} loading={saved.list.isFetchingNextPage} onMore={() => void saved.list.fetchNextPage()} />
      <PersonPanel
        project={project}
        // The list's own copy once it reloads; the last one seen when a filter now hides the row.
        person={notesFor && { kind: "creators", row: saved.rows.find((r) => r.id === notesFor.id) ?? notesFor }}
        onClose={() => setNotesFor(null)}
        saving={saved.patch.isPending}
        error={saved.patch.error}
        onPatch={(id, body) => saved.patch.mutate({ id, body })}
        onChange={() => void saved.refresh()}
      />
      <ConfirmDialog
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        title={`Remove ${ids.length} creators?`}
        confirmLabel="Remove"
        danger
        pending={saved.remove.isPending}
        error={saved.remove.error}
        onConfirm={() =>
          saved.remove.mutate(ids, {
            onSuccess: () => {
              setSelected(new Set());
              setConfirmDelete(false);
            },
          })
        }
      >
        Their notes, history and status go with them. You can save them again from a search.
      </ConfirmDialog>
    </Card>
  );
}

const withEmails = (r: Row<Lead>): Lead => ({ ...r.data, emails: r.emails?.length ? r.emails : r.data.emails });

/** The project's lead list: businesses saved by hand or by lead searches. */
export function SavedLeads({ project, searchId }: { project: Project; searchId?: string }) {
  const [status, setStatus] = useState("");
  const [website, setWebsite] = useState("");
  const [search, setSearch] = useState("");
  const saved = useSavedList<Lead, LeadRow>(project, "leads", { status: status || undefined, website: website || undefined, q: search || undefined, searchId });
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [notesFor, setNotesFor] = useState<LeadRow | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [checking, setChecking] = useState(false);
  const emails = useMutation({
    mutationFn: (ids: string[]) => api<{ checked: number; withEmails: number }>(`/projects/${project.id}/leads/emails`, { method: "POST", body: { ids, method: "website" } }),
    onSuccess: saved.refresh,
  });
  const toHubspot = useConnections(project).data?.some((connection) => connection.kind === "hubspot") ?? false;
  const hubspot = useMutation({
    // In parts, so none takes longer than a request may.
    mutationFn: async (picked: string[]) => {
      const sum = { added: 0, already: 0, unconfirmed: 0, refused: 0, left: 0 };
      for (let start = 0; start < picked.length; start += 100) {
        const part = await api<typeof sum>(`/projects/${project.id}/leads/hubspot`, { method: "POST", body: { ids: picked.slice(start, start + 100) } });
        for (const key of Object.keys(sum) as (keyof typeof sum)[]) sum[key] += part[key];
      }
      return sum;
    },
  });

  // Only rows on screen: a selection hidden by a filter must not be changed or removed.
  const ids = saved.rows.filter((r) => selected.has(r.id)).map((r) => r.id);
  const emailPrice = useDryRun<PriceRange>(ids.length ? { path: `/projects/${project.id}/leads/emails`, body: { ids: ids.slice(0, 100), method: "website" } } : null);
  const merged = saved.rows.map((r) => ({ ...withEmails(r), _row: r }));
  const columns: Column<(typeof merged)[number]>[] = [
    ...leadColumns().map((c) => c as unknown as Column<(typeof merged)[number]>),
    {
      key: "score",
      header: "Score",
      title: "How many reasons there are to contact them, 0 to 100",
      sortValue: (r) => r._row.score,
      render: (r) => (
        <button type="button" onClick={() => setNotesFor(r._row)} className="flex max-w-72 items-center gap-2 text-left text-[13px] text-muted hover:text-ink">
          <Score value={r._row.score} />
          <span className="truncate">{r._row.reasons[0]?.text ?? "No reasons yet"}</span>
        </button>
      ),
    },
    ...workColumns<Lead>(
      (row, s) => saved.patch.mutate({ id: row.id, body: { status: s } }),
      (row) => setNotesFor(row as LeadRow),
    ).map((c) => ({ ...c, render: (r: (typeof merged)[number]) => c.render(r._row), sortValue: c.sortValue ? (r: (typeof merged)[number]) => c.sortValue!(r._row) : undefined })),
  ];

  return (
    <>
    <CheckProgress project={project} onDone={() => void saved.refresh()} />
    <Card>
      <CardHeader
        title={`${saved.total} leads`}
        action={
          <div className="flex flex-wrap items-center gap-2">
            <ListFilters
              status={status}
              onStatus={setStatus}
              search={search}
              onSearch={setSearch}
              extra={
                <Select value={website} onChange={(event) => setWebsite(event.target.value)} aria-label="Website" className="h-8 w-36 text-[13px]">
                  <option value="">Any website</option>
                  <option value="yes">Has a website</option>
                  <option value="no">No website</option>
                </Select>
              }
            />
            <ExportButton filename={`${project.name}-leads.csv`} rows={async () => (await saved.all()).map((r) => ({ ...leadCsv([withEmails(r)])[0], status: PIPELINE_LABELS[r.status], score: r.score, reasons: r.reasons.map((reason) => reason.text).join("; "), next_contact: r.nextContactOn, last_contacted: r.lastContactedOn, notes: r.notes, tags: r.tags.join("; ") }))} />
          </div>
        }
      />
      <BulkBar
        count={ids.length}
        pending={saved.bulk.isPending}
        onStatus={(s) => saved.bulk.mutate({ ids, status: s })}
        onNext={(day) => saved.bulk.mutate({ ids, nextContactOn: day })}
        onTag={(tags) => saved.bulk.mutate({ ids, addTags: tags })}
        onDelete={() => setConfirmDelete(true)}
      >
        <Button size="sm" onClick={() => setChecking(true)} title="Looks at each selected business's website and reviews for reasons to contact it. The price is shown first.">
          <SearchCheck className="size-3.5" aria-hidden /> Check
        </Button>
        <Button size="sm" loading={emails.isPending} disabled={emailPrice.estimate?.max === 0} onClick={() => emails.mutate(ids.slice(0, 100))} title="Reads each selected business's homepage for a contact email. Leads without a website, or with an email already, are skipped.">
          <Mail className="size-3.5" aria-hidden /> Find emails
          {emailPrice.estimate && (emailPrice.estimate.max === 0 ? " · none to look up" : ` · ${priceRange(emailPrice.estimate)}`)}
        </Button>
        {toHubspot && (
          <Button size="sm" loading={hubspot.isPending} onClick={() => hubspot.mutate(ids)} title="Adds the selected leads to HubSpot as companies. Companies already there are left alone.">
            <Users className="size-3.5" aria-hidden /> HubSpot
          </Button>
        )}
        {hubspot.data && (
          <span className="text-muted">
            {hubspot.data.added} added to HubSpot, {hubspot.data.already} already there.
            {hubspot.data.unconfirmed > 0 && ` HubSpot did not confirm ${hubspot.data.unconfirmed}: press again in ten minutes, so none is added twice.`}
            {hubspot.data.refused > 0 && ` HubSpot refused ${hubspot.data.refused}.`}
            {hubspot.data.left > 0 && ` ${hubspot.data.left} left: press again.`}
          </span>
        )}
        {emails.data && <span className="text-muted">Found emails for {emails.data.withEmails} of {emails.data.checked} checked.</span>}
      </BulkBar>
      <ErrorNote error={saved.list.error ?? saved.patch.error ?? saved.bulk.error ?? emails.error ?? hubspot.error} />
      {saved.list.isPending ? (
        <Spinner />
      ) : saved.total === 0 && !status && !website && !search ? (
        <div className="p-4">
          <EmptyState title="No leads yet">Run a lead search, or save businesses from the lead finder. Every lead keeps its status, notes and tags here.</EmptyState>
        </div>
      ) : (
        <DataTable rows={merged} columns={columns} rowKey={(r) => r._row.id} caption="Leads" selection={{ selected, onChange: setSelected, label: (r) => r.name }} empty="No leads match." />
      )}
      <MoreRows shown={saved.rows.length} total={saved.total} loading={saved.list.isFetchingNextPage} onMore={() => void saved.list.fetchNextPage()} />
      <PersonPanel
        project={project}
        // The list's own copy once it reloads; the last one seen when a filter now hides the row.
        person={notesFor && { kind: "leads", row: saved.rows.find((r) => r.id === notesFor.id) ?? notesFor }}
        onClose={() => setNotesFor(null)}
        saving={saved.patch.isPending}
        error={saved.patch.error}
        onPatch={(id, body) => saved.patch.mutate({ id, body })}
        onChange={() => void saved.refresh()}
      />
      <ConfirmDialog
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        title={`Remove ${ids.length} leads?`}
        confirmLabel="Remove"
        danger
        pending={saved.remove.isPending}
        error={saved.remove.error}
        onConfirm={() =>
          saved.remove.mutate(ids, {
            onSuccess: () => {
              setSelected(new Set());
              setConfirmDelete(false);
            },
          })
        }
      >
        Their notes, history and status go with them. A later lead search may find and save them again.
      </ConfirmDialog>
      <CheckDialog project={project} ids={ids} open={checking} onClose={() => setChecking(false)} />
    </Card>
    </>
  );
}
