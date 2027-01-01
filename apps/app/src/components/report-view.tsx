"use client";

import { PIPELINE, PIPELINE_LABELS, PLATFORMS, type Platform, REPORT_SECTION_LABELS, type ReportCount, type ReportData, type ReportFeed, type ReportPeople, type ReportPlace } from "@openreach/shared";
import { type ReactNode, useEffect } from "react";
import { ExtLink } from "@/components/kit";
import { compact, num } from "@/lib/api";
import { showDay } from "@/lib/dates";

/** A report as its reader gets it (services/reports.ts in the API). */
export type ReportView = { title: string; note: string; from: string; to: string; createdAt: string; data: ReportData; brand: { name: string | null; credit: boolean; hasLogo: boolean } };

/** Reports are for clients and for paper: always the light colours, whatever this browser prefers. */
function useLightPage(title: string) {
  useEffect(() => {
    const root = document.documentElement;
    const [theme, name] = [root.getAttribute("data-theme"), document.title];
    root.setAttribute("data-theme", "light");
    // Also the file name a browser suggests for the PDF.
    document.title = title;
    return () => {
      if (theme) root.setAttribute("data-theme", theme);
      else root.removeAttribute("data-theme");
      document.title = name;
    };
  }, [title]);
}

const daysIn = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1;

function Figure({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-[13px] text-muted">{label}</dt>
      <dd className="font-display text-3xl font-semibold tabular">{value}</dd>
      {sub && <dd className="text-[13px] text-muted">{sub}</dd>}
    </div>
  );
}

const Counted = ({ label, count, days }: { label: string; count: ReportCount; days: number }) => (
  <Figure label={label} value={num(count.now)} sub={`${num(count.before)} in the ${days === 1 ? "day" : `${days} days`} before`} />
);

function Section({ title, figures, children }: { title: string; figures: ReactNode; children?: ReactNode }) {
  return (
    <section className="border-t border-line py-7 print:py-5">
      {/* One block, so a printed page never ends on a bare heading. */}
      <div className="break-inside-avoid">
        <h2 className="font-display text-xl font-semibold">{title}</h2>
        <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-5 sm:grid-cols-4">{figures}</dl>
      </div>
      {children}
    </section>
  );
}

const Sub = ({ children }: { children: ReactNode }) => <h3 className="mt-6 mb-2 break-after-avoid text-sm font-semibold">{children}</h3>;

function Feed({ title, feed, days, conversations }: { title: string; feed: ReportFeed; days: number; conversations?: boolean }) {
  return (
    <Section
      title={title}
      figures={
        <>
          <Counted label={conversations ? "People asking" : "Mentions"} count={feed.found} days={days} />
          <Figure label="Replied to" value={num(feed.replied)} />
          {!conversations && <Figure label="Positive" value={num(feed.positive)} />}
          {!conversations && <Figure label="Negative" value={num(feed.negative)} />}
        </>
      }
    >
      {feed.places.length > 0 && <p className="mt-4 text-[13px] text-muted">Found on {feed.places.map((place) => `${place.name} (${num(place.count)})`).join(", ")}.</p>}
      {feed.top.length > 0 && (
        <>
          <Sub>{conversations ? "Strongest requests" : "Most discussed"}</Sub>
          <ul className="space-y-2">
            {feed.top.map((item) => (
              <li key={item.url} className="break-inside-avoid text-sm">
                <ExtLink href={item.url}>{item.title}</ExtLink>
                <span className="block text-[13px] text-muted">
                  {item.place}, {showDay(item.on)}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </Section>
  );
}

function People({ title, people, days, children }: { title: string; people: ReportPeople; days: number; children?: ReactNode }) {
  const stages = PIPELINE.filter((stage) => stage !== "new" && people.stages[stage]);
  return (
    <Section
      title={title}
      figures={
        <>
          <Counted label="Added" count={people.added} days={days} />
          <Counted label="Contacted" count={people.contacted} days={days} />
          <Figure label="Won, in total" value={num(people.stages.won ?? 0)} />
        </>
      }
    >
      {stages.length > 0 && <p className="mt-4 text-[13px] text-muted">Where they stood when this was made: {stages.map((stage) => `${num(people.stages[stage])} ${PIPELINE_LABELS[stage].toLowerCase()}`).join(", ")}.</p>}
      {children}
    </Section>
  );
}

const rated = (place: ReportPlace) => (place.rating == null ? "no rating yet" : `${place.rating.toFixed(1)} from ${num(place.total)} reviews`);

function ReviewSection({ reviews }: { reviews: NonNullable<ReportData["reviews"]> }) {
  const added = reviews.own.reduce((sum, place) => sum + place.added, 0);
  const answered = reviews.own.reduce((sum, place) => sum + place.answered, 0);
  const latest = reviews.own.flatMap((place) => place.latest.map((review) => ({ ...review, name: place.name })));
  return (
    <Section
      title={REPORT_SECTION_LABELS.reviews}
      figures={
        <>
          {reviews.own.map((place) => (
            <Figure key={place.name} label={reviews.own.length > 1 ? place.name : "Rating"} value={place.rating?.toFixed(1) ?? "—"} sub={`${num(place.total)} reviews`} />
          ))}
          {reviews.own.length > 0 && <Figure label="New reviews" value={num(added)} />}
          {reviews.own.length > 0 && <Figure label="Answered" value={num(answered)} sub={added ? `of ${num(added)} new` : undefined} />}
        </>
      }
    >
      {latest.length > 0 && (
        <>
          <Sub>Latest reviews</Sub>
          <ul className="space-y-3">
            {latest.map((review) => (
              <li key={`${review.name}${review.on}${review.text}`} className="break-inside-avoid border-l-2 border-line pl-3 text-sm">
                <p className="break-words whitespace-pre-line">{review.text}</p>
                <p className="text-[13px] text-muted">
                  {review.rating != null && `${review.rating} of 5 stars, `}
                  {showDay(review.on)}
                  {reviews.own.length > 1 && `, ${review.name}`}
                </p>
              </li>
            ))}
          </ul>
        </>
      )}
      {reviews.competitors.length > 0 && (
        <>
          <Sub>Competitors</Sub>
          <ul className="space-y-1 text-sm">
            {reviews.competitors.map((place) => (
              <li key={place.name}>
                <span className="font-medium">{place.name}</span>
                <span className="text-muted">
                  {" "}
                  {rated(place)}
                  {place.added > 0 && `, ${num(place.added)} new`}
                  {place.average != null && ` averaging ${place.average}`}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </Section>
  );
}

/** The report page itself. `logo`: where its logo is served. `toolbar`: what the reader can do with it; not printed. */
export function ReportPage({ report, logo, toolbar }: { report: ReportView; logo: string; toolbar: ReactNode }) {
  useLightPage(report.title);
  const { data, brand } = report;
  const days = daysIn(report.from, report.to);
  return (
    <div className="min-h-dvh bg-bg text-ink print:min-h-0 print:bg-surface">
      <div className="mx-auto flex max-w-3xl flex-wrap items-center justify-end gap-2 px-4 pt-4 print:hidden">{toolbar}</div>
      <main className="mx-auto my-4 max-w-3xl rounded-lg border border-line bg-surface px-6 py-8 sm:px-12 sm:py-12 print:my-0 print:max-w-none print:border-0 print:p-0">
        {(brand.hasLogo || brand.name) && (
          <div className="mb-8 flex items-center gap-3">
            {brand.hasLogo && <img src={logo} alt={brand.name ?? ""} className="max-h-12 max-w-52 object-contain" />}
            {brand.name && !brand.hasLogo && <p className="font-display text-lg font-semibold">{brand.name}</p>}
          </div>
        )}
        <h1 className="font-display text-3xl font-semibold text-balance">{report.title}</h1>
        <p className="mt-2 text-muted">
          {data.project}, {showDay(report.from)} to {showDay(report.to)}
        </p>
        {report.note && <p className="mt-6 max-w-prose whitespace-pre-line">{report.note}</p>}
        <div className="mt-8">
          {data.mentions && <Feed title={REPORT_SECTION_LABELS.mentions} feed={data.mentions} days={days} />}
          {data.conversations && <Feed title={REPORT_SECTION_LABELS.conversations} feed={data.conversations} days={days} conversations />}
          {data.reviews && <ReviewSection reviews={data.reviews} />}
          {data.leads && <People title={REPORT_SECTION_LABELS.leads} people={data.leads} days={days} />}
          {data.creators && (
            <People title={REPORT_SECTION_LABELS.creators} people={data.creators} days={days}>
              {data.creators.top.length > 0 && (
                <>
                  <Sub>Added in this period</Sub>
                  <ul className="space-y-1 text-sm">
                    {data.creators.top.map((creator) => (
                      <li key={creator.url}>
                        <ExtLink href={creator.url}>{creator.name}</ExtLink>
                        <span className="text-muted">
                          {" "}
                          {PLATFORMS[creator.platform as Platform] ?? creator.platform}
                          {creator.followers != null && `, ${compact(creator.followers)} followers`}
                        </span>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </People>
          )}
        </div>
        {(brand.credit || (brand.hasLogo && brand.name)) && (
          <footer className="break-before-avoid flex flex-wrap justify-between gap-2 border-t border-line pt-4 text-[13px] text-muted">
            <span>{brand.name}</span>
            {brand.credit && (
              <a href="https://openreach.gg" target="_blank" rel="noopener" className="underline-offset-2 hover:underline">
                Made with OpenReach
              </a>
            )}
          </footer>
        )}
      </main>
    </div>
  );
}
