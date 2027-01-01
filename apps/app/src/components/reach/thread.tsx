"use client";

import { useQuery } from "@tanstack/react-query";
import { Check, Copy, PenLine, ShieldQuestion } from "lucide-react";
import { type ReactNode, useState } from "react";
import { Facts, Note, SidePanel } from "@/components/kit";
import { Button, ErrorNote, Input, Spinner, Textarea } from "@/components/ui";
import { num, usd } from "@/lib/api";
import { useLookup } from "@/lib/lookup";
import { ago, OutLink } from "./bits";

type Reply = { author: string | null; text: string; score: number | null; publishedAt: string | null; depth: number; url: string | null };
type Thread = { platform: "reddit" | "x"; url: string; community: string | null; title: string | null; text: string; author: string | null; publishedAt: string | null; score: number | null; comments: number | null; locked: boolean; replies: Reply[]; warnings: string[] };
type Rule = { title: string; text: string; aboutPromotion: boolean };
type DraftResult = { reply: string; promotionRules: Rule[]; locked: boolean; warnings: string[] };
type SubredditCheck = {
  subreddit: { name: string; url: string; title: string | null; description: string | null; members: number | null; access: string | null; posts: string | null; adult: boolean; postsPerDay: number | null; medianReplies: number | null; unansweredShare: number | null; newestPostAt: string | null };
  rules: Rule[];
  warnings: string[];
};

/** Posts that can be opened in full: a Reddit thread or a post on X. */
export const isThread = (url: string) => /^https:\/\/(www\.)?(reddit\.com\/r\/\w+\/comments\/\w+|(x|twitter)\.com\/\w+\/status\/\d+)/i.test(url);

/** Runs a lookup once when its panel opens: the button that opened it showed the price. */
function useOnOpen<T>(scopeId: string, name: string, input: Record<string, unknown>) {
  const lookup = useLookup<T>(scopeId, name);
  const key = JSON.stringify(input);
  const once = useQuery({ queryKey: ["opened", scopeId, name, key], queryFn: () => lookup.runAsync(input), staleTime: 30 * 60_000, retry: false, refetchOnWindowFocus: false, refetchOnReconnect: false });
  return once;
}

const Warnings = ({ items }: { items: string[] }) => items.map((warning) => <Note key={warning} tone="warn">{warning}</Note>);

const Byline = ({ author, at, score, extra }: { author: string | null; at: string | null; score: number | null; extra?: ReactNode }) => (
  <p className="flex flex-wrap gap-x-2 text-xs text-muted">
    <span className="font-medium text-ink">{author ?? "deleted account"}</span>
    <span>{ago(at)}</span>
    {score != null && <span>{num(score)} {score === 1 ? "like" : "likes"}</span>}
    {extra}
  </p>
);

function Rules({ rules }: { rules: Rule[] }) {
  return (
    <ul className="space-y-2">
      {rules.map((rule) => (
        <li key={`${rule.title}${rule.text}`} className={rule.aboutPromotion ? "border-l-2 border-warn pl-3" : "pl-3.5"}>
          <p className="text-[13px] font-medium">
            {rule.title}
            {rule.aboutPromotion && <span className="ml-2 font-mono text-[11px] text-warn">about promotion</span>}
          </p>
          {rule.text && rule.text !== rule.title && <p className="text-[13px] whitespace-pre-line text-muted">{rule.text}</p>}
        </li>
      ))}
    </ul>
  );
}

type Saved = DraftResult | null;
/** `saved` lives with the button that opens the panel: closing it must not lose a draft that was paid for and edited. */
type Keeps = { saved: Saved; onSave: (saved: Saved) => void };

function Draft({ scopeId, thread, saved, onSave }: { scopeId: string; thread: Thread } & Keeps) {
  const draft = useLookup<DraftResult>(scopeId, "draft_reply");
  const [instructions, setInstructions] = useState("");
  const [copied, setCopied] = useState(false);
  const write = () =>
    void draft.runAsync({
      url: thread.url,
      thread: { locked: thread.locked, title: thread.title, text: thread.text, replies: thread.replies.slice(0, 30).map(({ text: said }) => ({ text: said })) },
      ...(instructions.trim() ? { instructions: instructions.trim() } : {}),
    }).then((result) => onSave(result.data), () => undefined);
  if (thread.locked) return <Note>This thread is locked, so nobody can reply to it any more.</Note>;
  return (
    <section className="space-y-3">
      <h3 className="font-display text-sm font-semibold">Your reply</h3>
      <Input value={instructions} onChange={(event) => setInstructions(event.target.value)} maxLength={1000} placeholder="Anything to add? e.g. mention our free plan" aria-label="Instructions for the draft" />
      <div className="flex flex-wrap items-center gap-2">
        <Button edits variant="primary" size="sm" loading={draft.isPending} onClick={write}>
          <PenLine className="size-3.5" aria-hidden /> {saved ? "Write again" : "Draft a reply"} · from {usd(thread.platform === "reddit" ? 0.02 : 0.01)}
        </Button>
        {saved?.reply && (
          <Button
            size="sm"
            onClick={() => {
              void navigator.clipboard.writeText(saved.reply).then(() => {
                setCopied(true);
                setTimeout(() => setCopied(false), 2000);
              });
            }}
          >
            {copied ? <Check className="size-3.5" aria-hidden /> : <Copy className="size-3.5" aria-hidden />} {copied ? "Copied" : "Copy"}
          </Button>
        )}
      </div>
      <ErrorNote error={draft.error} />
      {saved && (
        <>
          <Textarea value={saved.reply} onChange={(event) => onSave({ ...saved, reply: event.target.value })} rows={8} aria-label="Reply draft" />
          <p className="text-[13px] text-muted">Check the facts and make it yours. You post it: OpenReach never does.</p>
          <Warnings items={saved.warnings} />
          {saved.promotionRules.length > 0 && (
            <div className="space-y-2">
              <p className="text-[13px] font-medium">{thread.community}'s rules on promotion</p>
              <Rules rules={saved.promotionRules} />
            </div>
          )}
        </>
      )}
    </section>
  );
}

function ThreadView({ scopeId, url, ...keeps }: { scopeId: string; url: string } & Keeps) {
  const read = useOnOpen<Thread>(scopeId, "read_thread", { url });
  if (read.isPending) return <Spinner label="Reading the thread" />;
  if (!read.data) return <ErrorNote error={read.error} />;
  const thread = read.data.data;
  return (
    <>
      <article className="space-y-2">
        <Byline author={thread.author} at={thread.publishedAt} score={thread.score} extra={<OutLink href={thread.url}>Open it</OutLink>} />
        {thread.title && <h3 className="text-[15px] font-medium">{thread.title}</h3>}
        {thread.text && <p className="text-[14px] break-words whitespace-pre-line">{thread.text}</p>}
      </article>
      <Warnings items={thread.warnings} />
      <Draft scopeId={scopeId} thread={thread} {...keeps} />
      <section className="space-y-3">
        <h3 className="font-display text-sm font-semibold">{thread.replies.length ? `${thread.replies.length} ${thread.replies.length === 1 ? "reply" : "replies"} read${thread.comments && thread.comments > thread.replies.length ? ` of ${num(thread.comments)}` : ""}` : "No replies yet"}</h3>
        <ul className="space-y-3">
          {thread.replies.map((reply, index) => (
            <li key={index} className="border-l border-line pl-3" style={{ marginLeft: `${Math.min(reply.depth, 4) * 12}px` }}>
              <Byline author={reply.author} at={reply.publishedAt} score={reply.score} />
              <p className="mt-0.5 text-[13px] break-words whitespace-pre-line">{reply.text}</p>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}

/** Opens a thread in a panel, to read it and draft a reply. Nothing for pages that are not threads. */
export function ThreadButton({ scopeId, url, where }: { scopeId: string; url: string; where: string | null }) {
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useState<Saved>(null);
  if (!isThread(url)) return null;
  return (
    <>
      <Button edits size="sm" variant="ghost" onClick={() => setOpen(true)} title="Read the post and its replies, and draft one of your own">
        <PenLine className="size-3.5" aria-hidden /> Read and reply · $0.02
      </Button>
      <SidePanel open={open} onClose={() => setOpen(false)} title="Thread" subtitle={where}>
        <ThreadView scopeId={scopeId} url={url} saved={saved} onSave={setSaved} />
      </SidePanel>
    </>
  );
}

function SubredditView({ scopeId, name }: { scopeId: string; name: string }) {
  const check = useOnOpen<SubredditCheck>(scopeId, "check_subreddit", { subreddit: name });
  if (check.isPending) return <Spinner label="Checking the subreddit" />;
  if (!check.data) return <ErrorNote error={check.error} />;
  const { subreddit: s, rules, warnings } = check.data.data;
  const promotion = rules.filter((rule) => rule.aboutPromotion);
  return (
    <>
      {s.description && <p className="text-[14px] text-muted">{s.description}</p>}
      {s.access && s.access !== "public" && <Note tone="warn">This community is {s.access}: not everyone can post here.</Note>}
      <Warnings items={warnings} />
      <Facts
        rows={[
          ["Members", num(s.members)],
          ["Posts a day", s.postsPerDay ?? "—"],
          ["Usual replies to a post", s.medianReplies ?? "—"],
          ["Posts without a reply", s.unansweredShare == null ? "—" : `${s.unansweredShare}%`],
          ["Latest post", ago(s.newestPostAt)],
          ["Posts allowed", s.posts ?? "links and text"],
        ]}
      />
      <section className="space-y-2">
        <h3 className="font-display text-sm font-semibold">{rules.length ? `${rules.length} rules${promotion.length ? `, ${promotion.length} about promotion` : ""}` : "No written rules"}</h3>
        {rules.length > 0 && <Rules rules={[...promotion, ...rules.filter((rule) => !rule.aboutPromotion)]} />}
      </section>
      <p className="text-[13px] text-muted">
        Moderators decide, whatever the rules say. When in doubt, ask them first. <OutLink href={s.url}>Open {s.name}</OutLink>
      </p>
    </>
  );
}

export function SubredditButton({ scopeId, community }: { scopeId: string; community: string }) {
  const [open, setOpen] = useState(false);
  const name = community.match(/^r\/(\w+)$/)?.[1];
  if (!name) return null;
  return (
    <>
      <Button edits size="sm" variant="ghost" onClick={() => setOpen(true)}>
        <ShieldQuestion className="size-3.5" aria-hidden /> Can I post here? · $0.03
      </Button>
      <SidePanel open={open} onClose={() => setOpen(false)} title={community} subtitle="Size, activity and rules">
        <SubredditView scopeId={scopeId} name={name} />
      </SidePanel>
    </>
  );
}
