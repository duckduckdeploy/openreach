"use client";

import { CONNECTION_EVENT_LABELS, CONNECTION_EVENTS, type ConnectionEvent, type ConnectionKind, type FeedList } from "@openreach/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, MessageSquare, Send, Sheet, Trash2, Users, Webhook } from "lucide-react";
import Link from "next/link";
import { type ReactNode, useState } from "react";
import { Check, ConfirmDialog, Group, Segmented } from "@/components/kit";
import { Badge, Button, Card, ErrorNote, Field, Input, PageHeader, Spinner } from "@/components/ui";
import { api, dateTime } from "@/lib/api";
import type { Project } from "@/lib/hooks";

export type Connection = {
  id: string;
  kind: ConnectionKind;
  name: string;
  hint: string | null;
  events: ConnectionEvent[];
  list: FeedList | null;
  active: boolean;
  failures: number;
  lastOkAt: string | null;
  lastError: string | null;
  createdAt: string;
};
type Created = Connection & { signingKey?: string; link?: string };

const connectionsKey = (projectId: string) => ["connections", projectId];
/** The owner's only: others get an empty answer without asking. */
export const useConnections = (project: Project) => useQuery({ enabled: project.role === "owner", queryKey: connectionsKey(project.id), queryFn: () => api<Connection[]>(`/projects/${project.id}/connections`) });

const KINDS: Record<ConnectionKind, { title: string; text: string; icon: typeof Webhook }> = {
  slack: { title: "Slack", text: "News in a channel as soon as a scheduled check finds it.", icon: MessageSquare },
  feed: { title: "Google Sheets or Excel", text: "A private link to your leads or creators as a live CSV file.", icon: Sheet },
  hubspot: { title: "HubSpot", text: "Add selected leads to your CRM as companies.", icon: Users },
  webhook: { title: "Webhook", text: "News as signed JSON, for Zapier, Make, n8n or your own code.", icon: Webhook },
};
const KIND_ORDER: ConnectionKind[] = ["slack", "feed", "hubspot", "webhook"];

function CopyText({ text, label = "Copy" }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      size="sm"
      onClick={() => {
        void navigator.clipboard.writeText(text).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 2000);
        });
      }}
    >
      <Copy className="size-3.5" aria-hidden /> {copied ? "Copied" : label}
    </Button>
  );
}

const Out = ({ href, children }: { href: string; children: ReactNode }) => (
  <a href={href} target="_blank" rel="noreferrer" className="text-accent-text underline underline-offset-2">
    {children}
  </a>
);

function Add({ project, kind, onDone }: { project: Project; kind: ConnectionKind; onDone: (created: Created) => void }) {
  const queryClient = useQueryClient();
  const [secret, setSecret] = useState("");
  const [name, setName] = useState("");
  const [events, setEvents] = useState<ConnectionEvent[]>([...CONNECTION_EVENTS]);
  const [list, setList] = useState<FeedList>("leads");
  const news = kind === "slack" || kind === "webhook";
  const create = useMutation({
    mutationFn: () =>
      api<Created>(`/projects/${project.id}/connections`, { method: "POST", body: { kind, name: name.trim() || undefined, ...(news ? { url: secret, events } : kind === "feed" ? { list } : { token: secret }) } }),
    onSuccess: (created) => {
      void queryClient.invalidateQueries({ queryKey: connectionsKey(project.id) });
      onDone(created);
    },
  });
  return (
    <form
      className="space-y-4 border-t border-line p-4"
      onSubmit={(event) => {
        event.preventDefault();
        create.mutate();
      }}
    >
      {kind === "slack" && (
        <ol className="list-decimal space-y-1 pl-5 text-[13px] text-muted">
          <li>
            Open <Out href="https://api.slack.com/apps">your Slack apps</Out>, create one from scratch and choose your workspace.
          </li>
          <li>Under Incoming Webhooks, turn them on, add one and pick a channel.</li>
          <li>Copy the webhook URL and paste it here.</li>
        </ol>
      )}
      {kind === "hubspot" && (
        <ol className="list-decimal space-y-1 pl-5 text-[13px] text-muted">
          <li>In HubSpot, open Development, Keys, Service keys, and create one. You need to be a super admin.</li>
          <li>Give it two permissions: crm.objects.companies.read and crm.objects.companies.write.</li>
          <li>Copy the key and paste it here. It is stored encrypted and never shown again.</li>
        </ol>
      )}
      {news && (
        <Field label={kind === "slack" ? "Webhook URL" : "Address to post to"}>
          <Input value={secret} onChange={(event) => setSecret(event.target.value)} required maxLength={2000} placeholder={kind === "slack" ? "https://hooks.slack.com/services/…" : "https://example.com/hook"} autoComplete="off" spellCheck={false} />
        </Field>
      )}
      {kind === "hubspot" && (
        <Field label="Service key">
          <Input type="password" value={secret} onChange={(event) => setSecret(event.target.value)} required maxLength={500} autoComplete="off" />
        </Field>
      )}
      {kind === "feed" && (
        <Group label="List">
          <Segmented label="List" value={list} onChange={setList} options={[{ id: "leads", label: "Leads" }, { id: "creators", label: "Creators" }]} />
        </Group>
      )}
      {news && (
        <>
          <Field label="Name" hint="Optional, to tell them apart.">
            <Input value={name} onChange={(event) => setName(event.target.value)} maxLength={100} placeholder={kind === "slack" ? "#new-leads" : "Zapier"} />
          </Field>
          <Group label="Tell it about">
            <div className="flex flex-wrap gap-x-5 gap-y-2">
              {CONNECTION_EVENTS.map((id) => (
                <Check key={id} checked={events.includes(id)} onChange={(on) => setEvents((all) => (on ? [...all, id] : all.filter((one) => one !== id)))}>
                  {CONNECTION_EVENT_LABELS[id]}
                </Check>
              ))}
            </div>
          </Group>
        </>
      )}
      {kind === "feed" && <p className="text-[13px] text-muted">Anyone who has the link can read the whole list, with contact details and your notes. Remove it here to close it.</p>}
      <ErrorNote error={create.error} />
      <Button type="submit" variant="primary" loading={create.isPending} disabled={news && !events.length}>
        {kind === "feed" ? "Make the link" : "Connect"}
      </Button>
    </form>
  );
}

/** What is only useful right after adding: a feed's link with how to use it, a webhook's signing key. */
function JustAdded({ project, created }: { project: Project; created: Created }) {
  const formula = created.link && `=IMPORTDATA("${created.link}")`;
  return (
    <div className="space-y-3 border-t border-line p-4 text-[13px]" role="status">
      {formula && (
        <>
          <p>In Google Sheets, paste this into the first cell of an empty sheet. It updates by itself.</p>
          <div className="flex flex-wrap items-center gap-2">
            <code className="min-w-0 flex-1 overflow-x-auto rounded-md border border-line bg-sunken px-2 py-1.5 font-mono text-xs whitespace-nowrap">{formula}</code>
            <CopyText text={formula} label="Copy formula" />
            <CopyText text={created.link!} label="Copy link" />
          </div>
          <p className="text-muted">In Excel, use the link with Data, From Web. Sharing the sheet shares the formula, and so the link.</p>
        </>
      )}
      {created.signingKey && (
        <>
          <p>This signing key proves a message came from OpenReach. Copy it now: it is not shown again.</p>
          <div className="flex flex-wrap items-center gap-2">
            <code className="min-w-0 flex-1 overflow-x-auto rounded-md border border-line bg-sunken px-2 py-1.5 font-mono text-xs whitespace-nowrap">{created.signingKey}</code>
            <CopyText text={created.signingKey} label="Copy key" />
          </div>
        </>
      )}
      {created.kind === "hubspot" && (
        <p>
          Connected. Select leads in <Link href={`/p/${project.id}/leads`} className="text-accent-text underline underline-offset-2">your lead list</Link> and press HubSpot.
        </p>
      )}
      {created.kind === "slack" && <p>Connected. Send a test below to see it in the channel.</p>}
    </div>
  );
}

function ConnectionRow({ project, connection, onRemoved }: { project: Project; connection: Connection; onRemoved: () => void }) {
  const queryClient = useQueryClient();
  const refresh = () => queryClient.invalidateQueries({ queryKey: connectionsKey(project.id) });
  const [removing, setRemoving] = useState(false);
  const path = `/connections/${connection.id}`;
  const news = connection.kind === "slack" || connection.kind === "webhook";
  const test = useMutation({ mutationFn: () => api<{ sent: boolean; problem: string | null }>(`${path}/test`, { method: "POST", body: {} }), onSettled: refresh });
  const activate = useMutation({ mutationFn: (active: boolean) => api(path, { method: "PATCH", body: { active } }), onSuccess: refresh });
  const link = useMutation({ mutationFn: () => api<{ link: string }>(`${path}/link`).then((found) => navigator.clipboard.writeText(found.link)) });
  const remove = useMutation({
    mutationFn: () => api(path, { method: "DELETE" }),
    onSuccess: () => {
      setRemoving(false);
      onRemoved();
      void refresh();
    },
  });
  const about = news ? connection.events.map((event) => CONNECTION_EVENT_LABELS[event].toLowerCase()).join(", ") : connection.kind === "feed" ? `Live CSV of ${connection.list}` : `Key ending in ${connection.hint?.slice(1)}`;
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
      <div className="min-w-0">
        <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
          {connection.name}
          <Badge>{connection.kind === "feed" ? "CSV link" : KINDS[connection.kind].title}</Badge>
          {!connection.active && <Badge tone="neg">off</Badge>}
        </p>
        <p className="mt-0.5 text-[13px] text-muted">
          {about}
          {connection.lastOkAt && ` · last ${connection.kind === "feed" ? "read" : "used"} ${dateTime(connection.lastOkAt)}`}
        </p>
        {connection.lastError && <p className="mt-1 text-[13px] text-neg">{connection.active || connection.failures < 10 ? "The last one failed" : "Turned off after failing ten times"}: {connection.lastError}</p>}
        {test.data?.sent && <p className="mt-1 text-[13px] text-muted">Test sent.</p>}
        <ErrorNote error={test.error ?? activate.error ?? link.error} />
      </div>
      <div className="flex items-center gap-1.5">
        {news && (
          <Button size="sm" loading={test.isPending} onClick={() => test.mutate()}>
            <Send className="size-3.5" aria-hidden /> Send a test
          </Button>
        )}
        {connection.kind === "feed" && (
          <Button size="sm" loading={link.isPending} onClick={() => link.mutate()}>
            <Copy className="size-3.5" aria-hidden /> {link.isSuccess ? "Copied" : "Copy link"}
          </Button>
        )}
        {connection.kind !== "hubspot" && (
          <Button size="sm" variant="ghost" loading={activate.isPending} onClick={() => activate.mutate(!connection.active)}>
            {connection.active ? "Turn off" : "Turn on"}
          </Button>
        )}
        <Button size="sm" variant="ghost" onClick={() => setRemoving(true)} aria-label={`Remove ${connection.name}`}>
          <Trash2 className="size-3.5" aria-hidden />
        </Button>
      </div>
      <ConfirmDialog open={removing} onClose={() => setRemoving(false)} onConfirm={() => remove.mutate()} title={`Remove ${connection.name}?`} confirmLabel="Remove" danger pending={remove.isPending} error={remove.error}>
        <p>{connection.kind === "feed" ? "The link stops working at once, also in sheets that use it." : connection.kind === "hubspot" ? "OpenReach forgets the key. Companies already added stay in HubSpot." : "It gets no more news from this project."}</p>
      </ConfirmDialog>
    </li>
  );
}

export function Connections({ project }: { project: Project }) {
  const connections = useConnections(project);
  const [adding, setAdding] = useState<ConnectionKind | null>(null);
  const [created, setCreated] = useState<Created | null>(null);
  const has = (kind: ConnectionKind) => connections.data?.some((connection) => connection.kind === kind);
  return (
    <>
      <PageHeader title="Connections" description="Take this project's news and lists to the tools you already use. Free, and you can undo any of them here." />
      <ErrorNote error={connections.error} />
      {connections.isPending && <Spinner />}
      {connections.data && connections.data.length > 0 && (
        <Card className="mb-6">
          <ul className="divide-y divide-line">
            {connections.data.map((connection) => (
              <ConnectionRow key={connection.id} project={project} connection={connection} onRemoved={() => setCreated((shown) => (shown?.id === connection.id ? null : shown))} />
            ))}
          </ul>
        </Card>
      )}
      <div className="space-y-3">
        {KIND_ORDER.filter((kind) => kind !== "hubspot" || !has("hubspot") || created?.kind === "hubspot").map((kind) => {
          const { title, text, icon: Icon } = KINDS[kind];
          const fresh = created?.kind === kind ? created : null;
          return (
            <Card key={kind}>
              <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                <div className="min-w-0">
                  <h2 className="flex items-center gap-2 text-sm font-semibold">
                    <Icon className="size-4 text-accent-text" aria-hidden /> {title}
                  </h2>
                  <p className="mt-0.5 text-[13px] text-muted">{text}</p>
                </div>
                {!(kind === "hubspot" && fresh) && (
                  <Button
                    size="sm"
                    aria-expanded={adding === kind}
                    aria-label={adding === kind ? `Cancel ${title}` : undefined}
                    onClick={() => {
                      setCreated(null);
                      setAdding(adding === kind ? null : kind);
                    }}
                  >
                    {adding === kind ? "Cancel" : kind === "feed" ? "Make a link" : "Connect"}
                  </Button>
                )}
              </div>
              {adding === kind && (
                <Add
                  project={project}
                  kind={kind}
                  onDone={(done) => {
                    setAdding(null);
                    setCreated(done);
                  }}
                />
              )}
              {fresh && <JustAdded project={project} created={fresh} />}
            </Card>
          );
        })}
      </div>
    </>
  );
}
