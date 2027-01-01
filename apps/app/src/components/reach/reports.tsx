"use client";

import { REPORT_SECTION_LABELS, REPORT_SECTIONS, type ReportSection } from "@openreach/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, Link2, Link2Off, Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Check, ConfirmDialog, Group } from "@/components/kit";
import { Badge, Button, Card, CardHeader, EmptyState, ErrorNote, Field, Input, PageHeader, Spinner, Textarea } from "@/components/ui";
import { api, dateOnly } from "@/lib/api";
import { lastMonth, localDay, showDay } from "@/lib/dates";
import type { Project } from "@/lib/hooks";

export type SavedReport = { canShare: boolean; shared: boolean; id: string; projectId: string; title: string; note: string; fromDay: string; toDay: string; link: string | null; createdAt: string };

const listKey = (projectId: string) => ["reports", projectId];

/** Turns a report's link on and off, and copies it. */
export function ShareReport({ report }: { report: SavedReport }) {
  const queryClient = useQueryClient();
  const [copied, setCopied] = useState(false);
  const share = useMutation({
    mutationFn: (shared: boolean) => api<SavedReport>(`/reports/${report.id}`, { method: "PATCH", body: { shared } }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["report", report.id] });
      void queryClient.invalidateQueries({ queryKey: listKey(report.projectId) });
    },
  });
  if (!report.link) {
    return (
      <>
        <ErrorNote error={share.error} />
        <Button size="sm" loading={share.isPending} onClick={() => share.mutate(true)} title="Anyone with the link can read the report, without an account">
          <Link2 className="size-3.5" aria-hidden /> Turn on a link
        </Button>
      </>
    );
  }
  const link = report.link;
  return (
    <>
      <ErrorNote error={share.error} />
      <Button
        size="sm"
        onClick={() => {
          void navigator.clipboard.writeText(link).then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
          });
        }}
      >
        <Copy className="size-3.5" aria-hidden /> {copied ? "Copied" : "Copy link"}
      </Button>
      <Button size="sm" variant="ghost" loading={share.isPending} onClick={() => share.mutate(false)} title="The link stops working at once. Turning it on again makes a new one">
        <Link2Off className="size-3.5" aria-hidden /> Turn off
      </Button>
    </>
  );
}

function NewReport({ project, onDone }: { project: Project; onDone: () => void }) {
  const queryClient = useQueryClient();
  const router = useRouter();
  const [period, setPeriod] = useState(lastMonth);
  const [title, setTitle] = useState("");
  const [note, setNote] = useState("");
  const [sections, setSections] = useState<ReportSection[]>([...REPORT_SECTIONS]);
  const create = useMutation({
    mutationFn: () => api<SavedReport>(`/projects/${project.id}/reports`, { method: "POST", body: { ...period, title: title.trim() || undefined, note, sections } }),
    onSuccess: (report) => {
      void queryClient.invalidateQueries({ queryKey: listKey(project.id) });
      router.push(`/report/${report.id}`);
    },
  });
  return (
    <Card className="mb-6">
      <CardHeader title="New report" description="Counts what this project already has, compared with the same number of days before. It costs nothing, and stays private until you turn on its link." />
      <form
        className="grid gap-4 p-4 sm:grid-cols-2"
        onSubmit={(event) => {
          event.preventDefault();
          create.mutate();
        }}
      >
        <Field label="From">
          <Input type="date" required value={period.from} max={period.to} onChange={(event) => setPeriod({ ...period, from: event.target.value })} />
        </Field>
        <Field label="To">
          <Input type="date" required value={period.to} min={period.from} max={localDay()} onChange={(event) => setPeriod({ ...period, to: event.target.value })} />
        </Field>
        <div className="sm:col-span-2">
          <Field label="Title">
            <Input value={title} onChange={(event) => setTitle(event.target.value)} maxLength={200} placeholder={`Report for ${project.name}`} />
          </Field>
        </div>
        <div className="sm:col-span-2">
          <Field label="A note to your client" hint="Shown above the numbers. Optional.">
            <Textarea value={note} onChange={(event) => setNote(event.target.value)} rows={3} maxLength={3000} placeholder="What went well, and what we do next month." />
          </Field>
        </div>
        <Group label="Include" className="sm:col-span-2">
          <div className="flex flex-wrap gap-x-5 gap-y-2">
            {REPORT_SECTIONS.map((section) => (
              <Check key={section} checked={sections.includes(section)} onChange={(on) => setSections((all) => (on ? [...all, section] : all.filter((id) => id !== section)))}>
                {REPORT_SECTION_LABELS[section]}
              </Check>
            ))}
          </div>
        </Group>
        <div className="flex flex-wrap items-center gap-2 sm:col-span-2">
          <Button type="submit" variant="primary" loading={create.isPending} disabled={!sections.length}>
            Make the report
          </Button>
          <Button variant="ghost" onClick={onDone}>
            Cancel
          </Button>
          <ErrorNote error={create.error} />
        </div>
      </form>
    </Card>
  );
}

export function Reports({ project }: { project: Project }) {
  const queryClient = useQueryClient();
  const reports = useQuery({ queryKey: listKey(project.id), queryFn: () => api<SavedReport[]>(`/projects/${project.id}/reports`) });
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<SavedReport | null>(null);
  const remove = useMutation({
    mutationFn: (id: string) => api(`/reports/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      setRemoving(null);
      void queryClient.invalidateQueries({ queryKey: listKey(project.id) });
    },
  });
  return (
    <>
      <PageHeader
        title="Client reports"
        description="Show a client what a month brought. Share it as a private link or a PDF, with your logo."
        action={
          !adding && (
            <Button edits variant="primary" onClick={() => setAdding(true)}>
              <Plus className="size-4" aria-hidden /> New report
            </Button>
          )
        }
      />
      {adding && <NewReport project={project} onDone={() => setAdding(false)} />}
      <ErrorNote error={reports.error} />
      {reports.isPending ? (
        <Spinner />
      ) : !reports.data?.length ? (
        !adding && (
          <EmptyState title="No reports yet">
            Your name and logo go on every report. Set them in{" "}
            <Link href="/settings#report-brand" className="text-accent-text underline-offset-2 hover:underline">
              Settings
            </Link>
            .
          </EmptyState>
        )
      ) : (
        <Card>
          <ul className="divide-y divide-line">
            {reports.data.map((report) => (
              <li key={report.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-2">
                    <Link href={`/report/${report.id}`} className="text-sm font-medium underline-offset-2 hover:underline">
                      {report.title}
                    </Link>
                    {report.shared ? <Badge tone="pos">link on</Badge> : <Badge>private</Badge>}
                  </p>
                  <p className="mt-0.5 text-[13px] text-muted">
                    {showDay(report.fromDay)} to {showDay(report.toDay)}, made {dateOnly(report.createdAt)}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {report.canShare && <ShareReport report={report} />}
                  <Button edits size="sm" variant="ghost" disabled={report.shared && !report.canShare} onClick={() => setRemoving(report)} aria-label={`Delete ${report.title}`}>
                    <Trash2 className="size-3.5" aria-hidden />
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}
      <ConfirmDialog open={removing !== null} onClose={() => setRemoving(null)} onConfirm={() => removing && remove.mutate(removing.id)} title="Delete this report?" confirmLabel="Delete" danger pending={remove.isPending} error={remove.error}>
        <p>“{removing?.title}” is removed for good{removing?.link ? ", and its link stops working" : ""}. The mentions, leads and reviews it counted stay.</p>
      </ConfirmDialog>
    </>
  );
}
