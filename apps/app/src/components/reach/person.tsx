"use client";

import {
  CONTACT_CHANNELS,
  CONTACT_LABELS,
  type ContactChannel,
  type Creator,
  type Draft,
  DRAFT_CHANNELS,
  DRAFT_LABELS,
  type DraftChannel,
  type Lead,
  type LeadCheck,
  type PipelineStatus,
  type Reason,
} from "@openreach/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Copy, Mail, PenLine, Trash2 } from "lucide-react";
import Link from "next/link";
import { type ReactNode, useEffect, useState } from "react";
import { Facts, SectionTitle, Segmented, SidePanel } from "@/components/kit";
import { Badge, Button, cx, ErrorNote, Field, Input, Select, Textarea, useCanEdit } from "@/components/ui";
import { api, dateOnly, num } from "@/lib/api";
import { localDay, showDay } from "@/lib/dates";
import type { Project } from "@/lib/hooks";
import { type PriceRange, priceRange, useDryRun } from "@/lib/price";

/** A saved lead or creator as the API returns it. */
export type Row<T> = {
  id: string;
  status: PipelineStatus;
  notes: string;
  tags: string[];
  createdAt: string;
  data: T;
  emails?: string[];
  nextContactOn: string | null;
  lastContactedOn: string | null;
};
export type LeadRow = Row<Lead> & { score: number; reasons: Reason[]; checks: LeadCheck; drafts: Partial<Record<DraftChannel, Draft>> };
export type Patch = Partial<Pick<Row<unknown>, "status" | "notes" | "tags" | "nextContactOn">>;
type Contact = { id: string; channel: ContactChannel; note: string; contactedOn: string };

export const tagList = (text: string) => [...new Set(text.split(",").map((t) => t.trim()).filter(Boolean))];

export function Score({ value }: { value: number }) {
  return <Badge tone={value >= 50 ? "accent" : "neutral"}>{value}</Badge>;
}

/** When to contact someone next: a date, or one of the usual waits. */
export function NextContact({ value, onChange, label = "Next contact" }: { value: string | null; onChange: (day: string | null) => void; label?: string }) {
  // While a date is typed it passes through others (year 2, then 20), so it counts once the field is left.
  const [typed, setTyped] = useState<string | null>(null);
  const commit = () => {
    if (typed !== null && typed !== (value ?? "") && (typed === "" || (typed >= "2000" && typed < "2100"))) onChange(typed || null);
    setTyped(null);
  };
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <Input
        type="date"
        value={typed ?? value ?? ""}
        onChange={(event) => setTyped(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key !== "Enter") return;
          event.preventDefault();
          commit();
        }}
        aria-label={label} className="h-8 w-40 text-[13px]"
      />
      {[
        [1, "Tomorrow"],
        [3, "3 days"],
        [7, "1 week"],
      ].map(([days, text]) => (
        <Button key={days} size="sm" variant="ghost" type="button" onClick={() => onChange(localDay(days as number))}>
          {text}
        </Button>
      ))}
      {value && (
        <Button size="sm" variant="ghost" type="button" onClick={() => onChange(null)}>
          Clear
        </Button>
      )}
    </div>
  );
}

/** A due date in a list, marked once the day has come. */
export function DueDay({ day }: { day: string | null }) {
  if (!day) return <span className="text-faint">—</span>;
  return <span className={cx("whitespace-nowrap text-[13px]", day <= localDay() ? "font-medium text-accent-text" : "text-muted")}>{day === localDay() ? "Today" : showDay(day)}</span>;
}

function useContacts(project: Project, kind: "leads" | "creators", id: string, onChange: () => void) {
  const queryClient = useQueryClient();
  const person = kind === "leads" ? { leadId: id } : { creatorId: id };
  const path = `/projects/${project.id}/contacts`;
  const key = ["contacts", id];
  const changed = () => {
    void queryClient.invalidateQueries({ queryKey: key });
    void queryClient.invalidateQueries({ queryKey: ["follow-ups", project.id] });
    onChange();
  };
  const list = useQuery({ queryKey: key, queryFn: () => api<Contact[]>(path, { query: person }) });
  const add = useMutation({
    mutationFn: (body: { channel: ContactChannel; note: string; contactedOn: string; nextContactOn?: string | null }) => api<Contact>(path, { method: "POST", body: { ...person, ...body } }),
    onSuccess: changed,
  });
  const remove = useMutation({ mutationFn: (contactId: string) => api(`${path}/${contactId}`, { method: "DELETE" }), onSuccess: changed });
  return { list, add, remove };
}

/** What was said and when, as the user records it. */
function History({ contacts }: { contacts: ReturnType<typeof useContacts> }) {
  const { list, add, remove } = contacts;
  const [channel, setChannel] = useState<ContactChannel>("email");
  const [note, setNote] = useState("");
  const [on, setOn] = useState(localDay());
  const [next, setNext] = useState<string | null>(null);
  const canEdit = useCanEdit();
  return (
    <section className="space-y-3">
      <SectionTitle>Contact history</SectionTitle>
      {canEdit && <form
        className="space-y-2 rounded-md border border-line p-3"
        onSubmit={(event) => {
          event.preventDefault();
          add.mutate(
            { channel, note: note.trim(), contactedOn: on, nextContactOn: next ?? undefined },
            {
              onSuccess: () => {
                setNote("");
                setNext(null);
              },
            },
          );
        }}
      >
        <div className="flex flex-wrap gap-2">
          <Select value={channel} onChange={(event) => setChannel(event.target.value as ContactChannel)} aria-label="How you contacted them" className="h-8 w-40 text-[13px]">
            {CONTACT_CHANNELS.map((id) => (
              <option key={id} value={id}>
                {CONTACT_LABELS[id]}
              </option>
            ))}
          </Select>
          <Input type="date" required value={on} max={localDay()} onChange={(event) => setOn(event.target.value)} aria-label="When" className="h-8 w-40 text-[13px]" />
        </div>
        <Textarea value={note} onChange={(event) => setNote(event.target.value)} rows={2} maxLength={2000} placeholder="What you said, or what they said" aria-label="Note" />
        <div>
          <p className="mb-1 text-xs text-muted">Contact them again</p>
          <NextContact value={next} onChange={setNext} label="Contact them again on" />
        </div>
        <Button type="submit" size="sm" loading={add.isPending}>
          <Check className="size-3.5" aria-hidden /> Add to history
        </Button>
        <ErrorNote error={add.error} />
      </form>}
      <ErrorNote error={list.error ?? remove.error} />
      <ul className="space-y-2">
        {list.data?.map((contact) => (
          <li key={contact.id} className="flex items-start justify-between gap-2 border-l-2 border-line pl-3 text-[13px]">
            <div className="min-w-0">
              <p>
                <span className="font-medium">{CONTACT_LABELS[contact.channel]}</span> <span className="text-muted">{showDay(contact.contactedOn)}</span>
              </p>
              {contact.note && <p className="mt-0.5 break-words whitespace-pre-wrap text-muted">{contact.note}</p>}
            </div>
            <Button edits size="sm" variant="ghost" onClick={() => remove.mutate(contact.id)} disabled={remove.isPending} aria-label={`Remove the ${CONTACT_LABELS[contact.channel].toLowerCase()} entry of ${showDay(contact.contactedOn)}`}>
              <Trash2 className="size-3.5" aria-hidden />
            </Button>
          </li>
        ))}
      </ul>
      {list.data?.length === 0 && <p className="text-[13px] text-muted">Nothing recorded yet.</p>}
    </section>
  );
}

/** An AI draft to edit, copy and send from the user's own account. */
function DraftBox({ project, row, onChange, onSent, sending }: { project: Project; row: LeadRow; onChange: () => void; onSent: (channel: DraftChannel) => void; sending: boolean }) {
  const [channel, setChannel] = useState<DraftChannel>("email");
  const [extra, setExtra] = useState("");
  const [edited, setEdited] = useState<Partial<Record<DraftChannel, Draft>>>({});
  const [copied, setCopied] = useState(false);
  const path = `/projects/${project.id}/leads/drafts`;
  const body = { ids: [row.id], channel, instructions: extra.trim() || undefined };
  const price = useDryRun<PriceRange>({ path, body: { ids: [row.id], channel } });
  const write = useMutation({
    mutationFn: async () => {
      const result = await api<{ drafts: (Draft & { channel: DraftChannel })[]; failed: string[] }>(path, { method: "POST", body });
      if (!result.drafts[0]) throw new Error(result.failed[0] ?? "No draft came back. Try again.");
      return result.drafts[0];
    },
    onSuccess: (draft) => {
      // Its own channel: another may have been picked while it was written.
      setEdited((all) => ({ ...all, [draft.channel]: draft }));
      onChange();
    },
  });
  const draft = edited[channel] ?? row.drafts[channel];
  const edit = (change: Partial<Draft>) => draft && setEdited((all) => ({ ...all, [channel]: { ...draft, ...change } }));
  const email = row.emails?.[0];
  return (
    <section className="space-y-3">
      <SectionTitle>Message</SectionTitle>
      <Segmented label="Kind of message" value={channel} onChange={setChannel} options={DRAFT_CHANNELS.map((id) => ({ id, label: DRAFT_LABELS[id] }))} />
      {!project.outreach?.sender && (
        <p className="text-[13px] text-muted">
          Add your name, offer and tone in the{" "}
          <Link href={`/p/${project.id}#messages`} className="text-accent-text underline-offset-2 hover:underline">
            project overview
          </Link>{" "}
          so drafts sound like you.
        </p>
      )}
      <Input value={extra} onChange={(event) => setExtra(event.target.value)} maxLength={1000} placeholder="Anything to add, e.g. mention our spring offer" aria-label="Extra instructions" />
      <Button size="sm" loading={write.isPending} onClick={() => write.mutate()}>
        <PenLine className="size-3.5" aria-hidden /> {draft ? "Write again" : "Write a draft"}
        {price.estimate && ` · ${priceRange(price.estimate)}`}
      </Button>
      <ErrorNote error={write.error} />
      {draft && (
        <div className="space-y-2">
          {channel === "email" && <Input value={draft.subject ?? ""} onChange={(event) => edit({ subject: event.target.value })} aria-label="Subject" placeholder="Subject" />}
          <Textarea value={draft.body} onChange={(event) => edit({ body: event.target.value })} rows={10} aria-label={DRAFT_LABELS[channel]} />
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              onClick={() => {
                void navigator.clipboard.writeText(channel === "email" && draft.subject ? `${draft.subject}\n\n${draft.body}` : draft.body).then(() => {
                  setCopied(true);
                  setTimeout(() => setCopied(false), 2000);
                });
              }}
            >
              <Copy className="size-3.5" aria-hidden /> {copied ? "Copied" : "Copy"}
            </Button>
            {channel === "email" && (
              <a
                href={`mailto:${email ? encodeURIComponent(email) : ""}?subject=${encodeURIComponent(draft.subject ?? "")}&body=${encodeURIComponent(draft.body)}`}
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-line px-2.5 text-[13px] font-medium hover:bg-sunken"
              >
                <Mail className="size-3.5" aria-hidden /> Open in your mail app
              </a>
            )}
            <Button size="sm" variant="ghost" loading={sending} onClick={() => onSent(channel)}>
              <Check className="size-3.5" aria-hidden /> {channel === "call" ? "I called them" : "I sent it"}
            </Button>
          </div>
          <p className="text-xs text-muted">Check the facts before you send it. OpenReach never sends messages for you.</p>
        </div>
      )}
    </section>
  );
}

const percent = (value: number) => `${value} / 100`;

/** Why to contact a lead, and what the checks saw. */
function Why({ project, row }: { project: Project; row: LeadRow }) {
  const { speed, page, reviews, ads, traffic, screenshot } = row.checks;
  const [noPicture, setNoPicture] = useState(false);
  const facts: [string, ReactNode][] = [];
  if (speed) facts.push(["Speed on a phone", percent(speed.performance)], ["Search engine setup", percent(speed.seo)], ["Ease of use for everyone", percent(speed.accessibility)]);
  if (page) facts.push(["On the homepage", page.readable ? [page.hasPhone && "phone", page.hasEmail && "email", page.hasForm && "form"].filter(Boolean).join(", ") || "no contact details" : "could not be read"], ["Social profiles", page.socials.join(", ") || "none linked"]);
  if (page?.platform) facts.push(["Website built with", page.platform]);
  if (traffic) facts.push(["Visits from Google a month", `about ${num(traffic.visits)}`], ["Searches it shows up for", num(traffic.keywords)], ["Sites linking to it", num(traffic.linkingSites)]);
  if (reviews) facts.push(["Reviews read", `${reviews.read}, ${reviews.answered} answered`]);
  if (ads) facts.push(["Google ads", ads.found ? `${ads.found} found` : "none running"]);
  const examples = reviews?.themes.flatMap((theme) => theme.examples.slice(0, 1)) ?? [];
  return (
    <section className="space-y-3">
      <SectionTitle>Reasons to contact them</SectionTitle>
      {row.reasons.length ? (
        <ul className="space-y-1.5 text-[13px]">
          {row.reasons.map((reason) => (
            <li key={reason.id} className="flex items-start justify-between gap-3">
              <span>{reason.text}</span>
              <span className="font-mono text-xs text-muted tabular">+{reason.weight}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-[13px] text-muted">{Object.keys(row.checks).length ? "Nothing stands out: this business looks well run." : "Nothing on Google Maps stands out. Check the lead to look at its website and reviews."}</p>
      )}
      {screenshot && !noPicture && (
        // Served by our API as a PNG for this user only; the image optimiser has no session to fetch it with.
        <img src={`/api/projects/${project.id}/leads/${row.id}/screenshot?at=${encodeURIComponent(screenshot.at)}`} alt={`The homepage of ${row.data.name} on a phone`} width={195} height={422} loading="lazy" onError={() => setNoPicture(true)} className="rounded-md border border-line" />
      )}
      {facts.length > 0 && <Facts rows={facts} />}
      {examples.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-xs text-muted">From their reviews</p>
          {examples.map((example) => (
            <blockquote key={example} className="border-l-2 border-line pl-3 text-[13px] text-muted">
              {example}
            </blockquote>
          ))}
        </div>
      )}
    </section>
  );
}

type PanelProps = { project: Project; onClose: () => void; onPatch: (id: string, patch: Patch) => void; onChange: () => void; saving: boolean; error?: unknown };

function PanelBody({ project, row, kind, onPatch, onChange, saving, error }: Omit<PanelProps, "onClose"> & { row: Row<unknown>; kind: "leads" | "creators" }) {
  const [notes, setNotes] = useState(row.notes);
  const [tags, setTags] = useState(row.tags.join(", "));
  const contacts = useContacts(project, kind, row.id, onChange);
  const lead = kind === "leads" ? (row as LeadRow) : null;
  const canEdit = useCanEdit();
  const changed = notes !== row.notes || tagList(tags).join() !== row.tags.join();
  return (
    <>
      <section className="space-y-2">
        <SectionTitle>Next contact</SectionTitle>
        {canEdit ? <NextContact value={row.nextContactOn} onChange={(nextContactOn) => onPatch(row.id, { nextContactOn })} /> : <DueDay day={row.nextContactOn} />}
        {row.lastContactedOn && <p className="text-xs text-muted">Last contacted {showDay(row.lastContactedOn)}</p>}
      </section>
      <ErrorNote error={error} />
      {lead && <Why key={lead.checks.screenshot?.at} project={project} row={lead} />}
      {lead && canEdit && <DraftBox project={project} row={lead} onChange={onChange} sending={contacts.add.isPending} onSent={(channel) => contacts.add.mutate({ channel, note: "", contactedOn: localDay() })} />}
      <History contacts={contacts} />
      <section className="space-y-3">
        <SectionTitle>Notes and tags</SectionTitle>
        <Textarea value={notes} onChange={(event) => setNotes(event.target.value)} rows={4} maxLength={5000} aria-label="Notes" readOnly={!canEdit} />
        <Field label="Tags" hint="Comma separated, e.g. launch, tier-1">
          <Input readOnly={!canEdit} value={tags} onChange={(event) => setTags(event.target.value)} />
        </Field>
        <Button edits variant="primary" loading={saving} disabled={!changed} onClick={() => onPatch(row.id, { notes, tags: tagList(tags) })}>
          Save notes
        </Button>
      </section>
    </>
  );
}

/** Everything about one saved lead or creator, in a side panel. */
export function PersonPanel({ person, onClose, onChange, ...rest }: PanelProps & { person: { kind: "leads"; row: LeadRow } | { kind: "creators"; row: Row<Creator> } | null }) {
  const title = person ? (person.kind === "leads" ? person.row.data.name : (person.row.data.name ?? person.row.data.handle)) : "";
  const { project, saving } = rest;
  // Read on its own, as a change can take the person out of the list behind the panel.
  const fresh = useQuery({
    queryKey: ["person", person?.row.id],
    queryFn: () => api<Row<unknown>>(`/projects/${project.id}/${person?.kind}/${person?.row.id}`),
    enabled: person !== null,
    staleTime: 0,
    gcTime: 0,
  });
  const { refetch } = fresh;
  const open = person !== null;
  useEffect(() => {
    if (open && !saving) void refetch({ cancelRefetch: false });
  }, [open, saving, refetch]);
  return (
    <SidePanel open={person !== null} onClose={onClose} title={title} subtitle={person ? `Saved ${dateOnly(person.row.createdAt)}` : undefined}>
      {person && <PanelBody key={person.row.id} kind={person.kind} row={fresh.data ?? person.row} onChange={() => { void refetch(); onChange(); }} {...rest} />}
    </SidePanel>
  );
}
