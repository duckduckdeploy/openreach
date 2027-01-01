"use client";

import { type Lead, type MentionStatus, REVIEW_WATCH_KINDS, type ReviewWatchKind } from "@openreach/shared";
import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Copy, EyeOff, PenLine, Play, Plus, Search, Star, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ConfirmDialog, Group, SCHEDULES, type Schedule, Segmented } from "@/components/kit";
import { MoreRows } from "@/components/research/lookup-ui";
import { Badge, Button, Card, CardHeader, cx, EmptyState, ErrorNote, Field, Input, PageHeader, Select, Spinner, Textarea, useCanEdit } from "@/components/ui";
import { api, dateTime, num } from "@/lib/api";
import type { Project } from "@/lib/hooks";
import { useLookup } from "@/lib/lookup";
import { type MonitorEstimate, monitorPrice, type PriceRange, priceRange, useDryRun, useLookupPrice } from "@/lib/price";
import { ago, OutLink } from "./bits";

type Watch = {
  id: string;
  placeId: string;
  kind: ReviewWatchKind;
  name: string;
  address: string | null;
  rating: number | null;
  totalReviews: number | null;
  schedule: Schedule;
  checking: boolean;
  lastCheckedAt: string | null;
  lastError: string | null;
  nextRunAt: string | null;
  unread: number;
  kept: number;
  estimate: MonitorEstimate;
};
type Review = { id: string; business: string; kind: ReviewWatchKind; author: string | null; rating: number | null; text: string; url: string | null; publishedAt: string | null; ownerAnswer: string | null; status: MentionStatus; draft: string | null };

const KINDS: Record<ReviewWatchKind, string> = { own: "My business", competitor: "A competitor" };
const SCHEDULE_LABELS: Record<Schedule, string> = { manual: "Manual", daily: "Daily", weekly: "Weekly", monthly: "Monthly" };
const watchesKey = (project: Project) => ["review-watches", project.id];

export const useReviewWatches = (project: Project) =>
  useQuery({
    queryKey: watchesKey(project),
    queryFn: () => api<Watch[]>(`/projects/${project.id}/review-watches`),
    refetchInterval: (query) => (query.state.data?.some((watch) => watch.checking) ? 2000 : false),
  });

function Stars({ value }: { value: number | null }) {
  if (value == null) return null;
  return (
    <span className="inline-flex items-center gap-0.5" title={`${value} of 5 stars`}>
      <span className="sr-only">{value} of 5 stars</span>
      {[1, 2, 3, 4, 5].map((star) => (
        <Star key={star} className={cx("size-3.5", star <= Math.round(value) ? "fill-price text-price" : "text-other")} aria-hidden />
      ))}
    </span>
  );
}

/** Finds a business on Google Maps, then watches it. Both prices are on their buttons. */
function AddWatch({ project, onDone }: { project: Project; onDone: () => void }) {
  const queryClient = useQueryClient();
  const [query, setQuery] = useState("");
  const [place, setPlace] = useState<Lead | null>(null);
  const [kind, setKind] = useState<ReviewWatchKind>("own");
  const [schedule, setSchedule] = useState<Schedule>("weekly");
  const input = { query: query.trim(), pages: 1 };
  const find = useLookup<{ leads: Lead[] }>(project.id, "find_leads");
  const findPrice = useLookupPrice(project.id, "find_leads", input.query.length > 1 ? input : null);
  const path = `/projects/${project.id}/review-watches`;
  const body = place && { place: { placeId: place.placeId, name: place.name, address: place.address, rating: place.rating, reviews: place.reviews }, kind, schedule };
  const price = useDryRun<MonitorEstimate>(body ? { path, body } : null);
  const create = useMutation({
    mutationFn: () => api(path, { method: "POST", body: body ?? {}, query: { maxCostUsd: price.estimate?.run.max ?? undefined } }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: watchesKey(project) });
      onDone();
    },
  });
  return (
    <Card className="mb-6">
      <CardHeader title="Watch a business" description="Your own, to answer new reviews quickly, or a competitor, to see what their customers complain about." />
      <div className="space-y-4 p-4">
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            setPlace(null);
            if (input.query.length > 1) find.run(input);
          }}
        >
          <div className="min-w-64 flex-1">
            <Field label="Name and town">
              <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Ace Plumbing, Austin" maxLength={120} required />
            </Field>
          </div>
          <Button type="submit" loading={find.isPending}>
            <Search className="size-4" aria-hidden /> Find on Google Maps{findPrice.estimate && ` · ${priceRange(findPrice.estimate)}`}
          </Button>
        </form>
        <ErrorNote error={find.error} />
        {find.data && find.data.leads.length === 0 && <p className="text-[13px] text-muted">Nothing found. Add the town, or check the spelling.</p>}
        {find.data && find.data.leads.length > 0 && (
          <fieldset>
            <legend className="mb-1.5 text-[13px] font-medium">Which one?</legend>
            <ul className="max-h-64 divide-y divide-line overflow-y-auto rounded-md border border-line">
              {find.data.leads.map((lead) => (
                <li key={lead.placeId}>
                  <label className="flex cursor-pointer items-start gap-2.5 px-3 py-2 text-[13px] hover:bg-sunken">
                    <input type="radio" name="place" className="mt-0.5 accent-(--color-accent)" checked={place?.placeId === lead.placeId} onChange={() => setPlace(lead)} />
                    <span className="min-w-0">
                      <span className="font-medium">{lead.name}</span>
                      <span className="block text-muted">
                        {lead.address ?? "no address"}
                        {lead.rating != null && ` · ${lead.rating.toFixed(1)} from ${num(lead.reviews)} reviews`}
                      </span>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          </fieldset>
        )}
        {place && (
          <div className="flex flex-wrap gap-6">
            <Group label="This is">
              <Segmented label="This is" value={kind} onChange={setKind} options={REVIEW_WATCH_KINDS.map((id) => ({ id, label: KINDS[id] }))} />
            </Group>
            <Group label="Check for new reviews">
              <Segmented label="Check for new reviews" value={schedule} onChange={setSchedule} options={SCHEDULES.map((id) => ({ id, label: SCHEDULE_LABELS[id] }))} />
            </Group>
          </div>
        )}
        <ErrorNote error={create.error} />
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="primary" disabled={!place || !price.estimate} loading={create.isPending} onClick={() => create.mutate()}>
            Watch reviews
          </Button>
          <Button variant="ghost" onClick={onDone}>
            Cancel
          </Button>
          {place && <span className="text-[13px] text-muted">{price.estimate ? `Reads the newest 50 now. ${monitorPrice(price.estimate)}` : "Checking price…"}</span>}
        </div>
      </div>
    </Card>
  );
}

function WatchRow({ project, watch }: { project: Project; watch: Watch }) {
  const queryClient = useQueryClient();
  const refresh = () => queryClient.invalidateQueries({ queryKey: watchesKey(project) });
  const [removing, setRemoving] = useState(false);
  const canEdit = useCanEdit();
  const patch = useMutation({ mutationFn: (schedule: Schedule) => api(`/review-watches/${watch.id}`, { method: "PATCH", body: { schedule } }), onSuccess: refresh });
  const check = useMutation({ mutationFn: () => api(`/review-watches/${watch.id}/checks`, { method: "POST", body: {}, query: { maxCostUsd: watch.estimate.run.max ?? undefined } }), onSuccess: refresh });
  const remove = useMutation({
    mutationFn: () => api(`/review-watches/${watch.id}`, { method: "DELETE" }),
    onSuccess: () => {
      setRemoving(false);
      void refresh();
      void queryClient.invalidateQueries({ queryKey: ["reviews", project.id] });
    },
  });
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
      <div className="min-w-0">
        <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
          {watch.name}
          <Badge tone={watch.kind === "own" ? "accent" : "neutral"}>{watch.kind === "own" ? "mine" : "competitor"}</Badge>
          {watch.unread > 0 && <Badge tone="accent">{watch.unread} new</Badge>}
        </p>
        <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[13px] text-muted">
          <Stars value={watch.rating} />
          {watch.rating != null && <span className="font-mono tabular">{watch.rating.toFixed(1)}</span>}
          <span>
            {num(watch.totalReviews)} reviews · {watch.checking ? "checking now…" : watch.lastCheckedAt ? `checked ${dateTime(watch.lastCheckedAt)}` : "not checked yet"}
          </span>
        </p>
        {watch.lastError && <p className="mt-1 text-[13px] text-neg">The last check failed: {watch.lastError}</p>}
        <ErrorNote error={patch.error ?? check.error} />
      </div>
      <div className="flex items-center gap-1.5">
        <Select value={watch.schedule} onChange={(event) => patch.mutate(event.target.value as Schedule)} aria-label={`How often to check ${watch.name}`} className="h-8 w-28 text-[13px]" disabled={patch.isPending || !canEdit}>
          {SCHEDULES.map((schedule) => (
            <option key={schedule} value={schedule}>
              {SCHEDULE_LABELS[schedule]}
            </option>
          ))}
        </Select>
        <Button edits size="sm" loading={check.isPending || watch.checking} onClick={() => check.mutate()}>
          <Play className="size-3.5" aria-hidden /> Check now · {priceRange(watch.estimate.run)}
        </Button>
        <Button edits size="sm" variant="ghost" onClick={() => setRemoving(true)} aria-label={`Stop watching ${watch.name}`}>
          <Trash2 className="size-3.5" aria-hidden />
        </Button>
      </div>
      <ConfirmDialog open={removing} onClose={() => setRemoving(false)} onConfirm={() => remove.mutate()} title={`Stop watching ${watch.name}?`} confirmLabel="Stop watching" danger pending={remove.isPending} error={remove.error}>
        <p>Its {num(watch.kept)} reviews kept here are removed too, with their drafts. Nothing changes on Google.</p>
      </ConfirmDialog>
    </li>
  );
}

function ReviewItem({ project, review, onStatus, onChange }: { project: Project; review: Review; onStatus: (status: MentionStatus) => void; onChange: () => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const path = `/projects/${project.id}/reviews/${review.id}/reply`;
  const canReply = review.kind === "own" && !review.ownerAnswer;
  const text = draft ?? review.draft;
  const price = useDryRun<PriceRange>(open ? { path, body: {} } : null);
  const write = useMutation({
    mutationFn: () => api<{ draft: string }>(path, { method: "POST", body: {} }),
    onSuccess: (result) => {
      setDraft(result.draft);
      onChange();
    },
  });
  return (
    <li className={cx("border-b border-line px-4 py-3 last:border-b-0", review.status === "ignored" && "opacity-60")}>
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-2 text-xs text-muted">
            <Stars value={review.rating} />
            <span className="font-medium text-ink">{review.business}</span>
            {review.author && <span>by {review.author}</span>}
            <span>{ago(review.publishedAt)}</span>
            {review.status === "new" && <span className="rounded-sm bg-accent-soft px-1 font-mono text-[10px] uppercase text-accent-text">new</span>}
          </p>
          <p className="mt-1 max-w-3xl text-[14px] break-words whitespace-pre-line">{review.text || <span className="text-muted">Stars only, no text.</span>}</p>
          {review.ownerAnswer && (
            <blockquote className="mt-2 max-w-3xl border-l-2 border-line pl-3 text-[13px] break-words text-muted">
              <span className="font-medium">Answered:</span> {review.ownerAnswer}
            </blockquote>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {canReply && (
            <Button edits size="sm" onClick={() => setOpen(!open)} aria-expanded={open}>
              <PenLine className="size-3.5" aria-hidden /> Reply
            </Button>
          )}
          {review.kind === "own" && (
            <Button edits size="sm" variant={review.status === "replied" ? "secondary" : "ghost"} aria-pressed={review.status === "replied"} onClick={() => onStatus(review.status === "replied" ? "read" : "replied")}>
              <Check className="size-3.5" aria-hidden /> Replied
            </Button>
          )}
          <Button edits size="sm" variant="ghost" aria-pressed={review.status === "ignored"} onClick={() => onStatus(review.status === "ignored" ? "read" : "ignored")}>
            <EyeOff className="size-3.5" aria-hidden /> {review.status === "ignored" ? "Restore" : "Ignore"}
          </Button>
        </div>
      </div>
      {open && canReply && (
        <div className="mt-3 max-w-3xl space-y-2">
          {text != null && <Textarea value={text} onChange={(event) => setDraft(event.target.value)} rows={5} aria-label={`Reply to the review${review.author ? ` by ${review.author}` : ""}`} />}
          <ErrorNote error={write.error} />
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" loading={write.isPending} onClick={() => write.mutate()}>
              <PenLine className="size-3.5" aria-hidden /> {text == null ? "Write a draft" : "Write again"}
              {price.estimate && ` · ${priceRange(price.estimate)}`}
            </Button>
            {text != null && (
              <Button
                size="sm"
                onClick={() => {
                  void navigator.clipboard.writeText(text).then(() => {
                    setCopied(true);
                    setTimeout(() => setCopied(false), 2000);
                  });
                }}
              >
                <Copy className="size-3.5" aria-hidden /> {copied ? "Copied" : "Copy"}
              </Button>
            )}
            {review.url && (
              <OutLink href={review.url} className="text-[13px] text-accent-text">
                Open on Google
              </OutLink>
            )}
          </div>
          <p className="text-xs text-muted">Read it over, then post it on Google yourself. OpenReach never posts for you.</p>
        </div>
      )}
    </li>
  );
}

const FILTERS = [
  { id: "new", label: "New" },
  { id: "unanswered", label: "Needs a reply" },
  { id: "all", label: "All" },
] as const;
type Filter = (typeof FILTERS)[number]["id"];
const PAGE = 50;

function Feed({ project, watches }: { project: Project; watches: Watch[] }) {
  const queryClient = useQueryClient();
  const [filter, setFilter] = useState<Filter>(watches.some((watch) => watch.unread) ? "new" : "all");
  const [watchId, setWatchId] = useState("");
  const query = { status: filter === "all" ? undefined : filter, watchId: watchId || undefined };
  const feed = useInfiniteQuery({
    queryKey: ["reviews", project.id, query],
    queryFn: ({ pageParam }) => api<{ total: number; reviews: Review[] }>(`/projects/${project.id}/reviews`, { query: { ...query, limit: PAGE, offset: pageParam } }),
    initialPageParam: 0,
    getNextPageParam: (last, pages) => {
      const seen = pages.reduce((sum, page) => sum + page.reviews.length, 0);
      return last.reviews.length && seen < last.total ? seen : undefined;
    },
    placeholderData: keepPreviousData,
  });
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["reviews", project.id] });
    void queryClient.invalidateQueries({ queryKey: watchesKey(project) });
  };
  const mark = useMutation({ mutationFn: (body: { ids: string[]; status: MentionStatus }) => api(`/projects/${project.id}/reviews/status`, { method: "POST", body }), onSuccess: refresh });
  const rows = feed.data?.pages.flatMap((page) => page.reviews) ?? [];
  const total = feed.data?.pages[0]?.total ?? 0;
  const unread = rows.filter((review) => review.status === "new").map((review) => review.id);
  return (
    <Card>
      <CardHeader
        title={total === 1 ? "1 review" : `${num(total)} reviews`}
        action={
          <div className="flex flex-wrap items-center gap-2">
            {watches.length > 1 && (
              <Select value={watchId} onChange={(event) => setWatchId(event.target.value)} aria-label="Business" className="h-8 w-44 text-[13px]">
                <option value="">Every business</option>
                {watches.map((watch) => (
                  <option key={watch.id} value={watch.id}>
                    {watch.name}
                  </option>
                ))}
              </Select>
            )}
            <Segmented label="Show" value={filter} onChange={setFilter} options={FILTERS.map((option) => ({ ...option }))} />
            {unread.length > 0 && (
              <Button edits size="sm" variant="ghost" loading={mark.isPending} onClick={() => mark.mutate({ ids: unread, status: "read" })}>
                Mark {unread.length} read
              </Button>
            )}
          </div>
        }
      />
      <ErrorNote error={feed.error ?? mark.error} />
      {feed.isPending ? (
        <Spinner />
      ) : rows.length === 0 ? (
        <div className="p-4">
          <EmptyState title={filter === "unanswered" ? "Every review has an answer" : filter === "new" ? "No new reviews" : "No reviews yet"}>New reviews show up here after each check.</EmptyState>
        </div>
      ) : (
        <ul>
          {rows.map((review) => (
            <ReviewItem key={review.id} project={project} review={review} onStatus={(status) => mark.mutate({ ids: [review.id], status })} onChange={refresh} />
          ))}
        </ul>
      )}
      <MoreRows shown={rows.length} total={total} loading={feed.isFetchingNextPage} onMore={() => void feed.fetchNextPage()} />
    </Card>
  );
}

export function Reviews({ project }: { project: Project }) {
  const queryClient = useQueryClient();
  const watches = useReviewWatches(project);
  const [adding, setAdding] = useState(false);
  const checking = watches.data?.some((watch) => watch.checking) ?? false;
  const wasChecking = useRef(false);
  useEffect(() => {
    // A check just ended: its reviews are in, and it spent money.
    if (wasChecking.current && !checking) for (const queryKey of [["reviews", project.id], ["balance"]]) void queryClient.invalidateQueries({ queryKey });
    wasChecking.current = checking;
  }, [checking, project.id, queryClient]);
  const list = watches.data ?? [];
  return (
    <>
      <PageHeader
        title="Google reviews"
        description="New reviews of your business and your competitors. Get a reply drafted, edit it and post it yourself."
        action={
          !adding && (
            <Button edits variant="primary" onClick={() => setAdding(true)}>
              <Plus className="size-4" aria-hidden /> Watch a business
            </Button>
          )
        }
      />
      {adding && <AddWatch project={project} onDone={() => setAdding(false)} />}
      <ErrorNote error={watches.error} />
      {watches.isPending ? (
        <Spinner />
      ) : list.length === 0 ? (
        !adding && (
          <EmptyState title="No businesses watched yet">
            Add your own business to hear about new reviews, and a competitor or two to learn what their customers are unhappy with.
          </EmptyState>
        )
      ) : (
        <div className="space-y-6">
          <Card>
            <ul className="divide-y divide-line">
              {list.map((watch) => (
                <WatchRow key={watch.id} project={project} watch={watch} />
              ))}
            </ul>
          </Card>
          <Feed project={project} watches={list} />
        </div>
      )}
    </>
  );
}
