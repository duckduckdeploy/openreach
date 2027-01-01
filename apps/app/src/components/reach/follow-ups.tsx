"use client";

import type { Creator } from "@openreach/shared";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Segmented } from "@/components/kit";
import { type Column, DataTable } from "@/components/research/data-table";
import { Button, Card, CardHeader, EmptyState, ErrorNote, PageHeader, Spinner } from "@/components/ui";
import { api } from "@/lib/api";
import { localDay, showDay } from "@/lib/dates";
import type { Project } from "@/lib/hooks";
import { PlatformBadge, StatusSelect } from "./bits";
import { DueDay, type LeadRow, type Patch, PersonPanel, type Row } from "./person";

type Due = { by: string; total: number; leads: LeadRow[]; creators: Row<Creator>[] };
type Item = { kind: "leads"; row: LeadRow } | { kind: "creators"; row: Row<Creator> };

export const useFollowUps = (project: Project, by: string) =>
  useQuery({ queryKey: ["follow-ups", project.id, by], queryFn: () => api<Due>(`/projects/${project.id}/follow-ups`, { query: { by } }), placeholderData: keepPreviousData });

const nameOf = (item: Item) => (item.kind === "leads" ? item.row.data.name : (item.row.data.name ?? item.row.data.handle));

/** Everyone to get back to, leads and creators together, the longest waiting first. */
export function FollowUps({ project }: { project: Project }) {
  const queryClient = useQueryClient();
  const [range, setRange] = useState<"today" | "week">("today");
  const due = useFollowUps(project, localDay(range === "week" ? 7 : 0));
  const [open, setOpen] = useState<Item | null>(null);
  const refresh = () => {
    for (const key of ["follow-ups", "leads", "creators"]) void queryClient.invalidateQueries({ queryKey: [key, project.id] });
  };
  const patch = useMutation({
    mutationFn: ({ item, body }: { item: Item; body: Patch }) => api<Item["row"]>(`/projects/${project.id}/${item.kind}/${item.row.id}`, { method: "PATCH", body }),
    onSuccess: (row, { item }) => {
      setOpen((current) => (current?.row.id === row.id ? ({ kind: item.kind, row } as Item) : current));
      refresh();
    },
  });
  // A new draft or history entry changes the person on the server; the list that reloads has the new copy.
  const items: Item[] = [...(due.data?.leads.map((row) => ({ kind: "leads" as const, row })) ?? []), ...(due.data?.creators.map((row) => ({ kind: "creators" as const, row })) ?? [])].sort((a, b) =>
    (a.row.nextContactOn ?? "").localeCompare(b.row.nextContactOn ?? ""),
  );
  const person = open && (items.find((item) => item.row.id === open.row.id) ?? open);

  const columns: Column<Item>[] = [
    {
      key: "name",
      header: "Who",
      rowHeader: true,
      sortValue: (item) => nameOf(item).toLowerCase(),
      render: (item) => (
        <button type="button" onClick={() => setOpen(item)} className="max-w-72 truncate text-left font-medium underline-offset-2 hover:underline">
          {nameOf(item)}
        </button>
      ),
    },
    { key: "kind", header: "Kind", render: (item) => (item.kind === "leads" ? <span className="text-[13px] text-muted">{item.row.data.category ?? "Business"}</span> : <PlatformBadge platform={item.row.data.platform} />) },
    { key: "due", header: "Due", sortValue: (item) => item.row.nextContactOn, render: (item) => <DueDay day={item.row.nextContactOn} /> },
    { key: "last", header: "Last contact", sortValue: (item) => item.row.lastContactedOn, render: (item) => <span className="text-[13px] text-muted">{showDay(item.row.lastContactedOn)}</span> },
    { key: "status", header: "Status", render: (item) => <StatusSelect value={item.row.status} onChange={(status) => patch.mutate({ item, body: { status } })} label="Outreach status" /> },
    { key: "notes", header: "Notes", render: (item) => <span className="block max-w-64 truncate text-[13px] text-muted">{item.row.notes || "—"}</span> },
    {
      key: "later",
      header: "Later",
      render: (item) => (
        <span className="flex gap-1">
          {[1, 7].map((days) => (
            <Button edits key={days} size="sm" variant="ghost" disabled={patch.isPending} onClick={() => patch.mutate({ item, body: { nextContactOn: localDay(days) } })}>
              {days === 1 ? "Tomorrow" : "1 week"}
            </Button>
          ))}
        </span>
      ),
    },
  ];

  return (
    <>
      <PageHeader title="Follow-ups" description="Leads and creators you planned to contact. Open one to see its history, write a message and set the next date." />
      <Card>
        <CardHeader
          title={due.data ? `${due.data.total} to contact` : "To contact"}
          action={
            <Segmented
              label="Due"
              value={range}
              onChange={setRange}
              options={[
                { id: "today", label: "Due today" },
                { id: "week", label: "Next 7 days" },
              ]}
            />
          }
        />
        <ErrorNote error={due.error ?? patch.error} />
        {due.isPending ? (
          <Spinner />
        ) : items.length === 0 ? (
          <div className="p-4">
            <EmptyState title={range === "today" ? "Nobody is due today" : "Nobody is due this week"}>Set a next contact date on a lead or creator and they show up here on the day.</EmptyState>
          </div>
        ) : (
          <>
            <DataTable rows={items} columns={columns} rowKey={(item) => item.row.id} caption="Follow-ups" />
            {due.data && due.data.total > items.length && <p className="border-t border-line px-4 py-2 text-[13px] text-muted">Showing the {items.length} waiting longest.</p>}
          </>
        )}
      </Card>
      <PersonPanel project={project} person={person} onClose={() => setOpen(null)} onPatch={(_id, body) => person && patch.mutate({ item: person, body })} onChange={refresh} saving={patch.isPending} error={patch.error} />
    </>
  );
}
