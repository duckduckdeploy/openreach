import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { client, readyUser, signUp } from "./client";
import { harness } from "./harness";

const mails = vi.hoisted(() => [] as { to: string; subject: string; text: string }[]);
vi.mock("nodemailer", () => ({ default: { createTransport: () => ({ sendMail: async (mail: never) => void mails.push(mail), close: () => {} }) } }));
vi.hoisted(() => {
  process.env.SMTP_URL = "smtp://127.0.0.1:1";
});

let data: typeof import("../src/db");
let summary: typeof import("../src/services/summary");
beforeAll(async () => {
  await import("../src/jobs/reviews");
  await import("../src/jobs/summary");
  await import("../src/jobs/scheduler");
  data = await import("../src/db");
  summary = await import("../src/services/summary");
});

const run = (name: string, payload: object = {}) => harness.jobs.get(name)!(payload, { info: () => {}, error: console.error });
/** Runs the check that was queued last for a watch. */
const check = (watchId: string) => run("reviews.check", harness.enqueued.filter((job) => job.name === "reviews.check" && (job.data as { watchId: string }).watchId === watchId).at(-1)!.data as object);
const paid = (path: string) => harness.fake.requests.filter((request) => request.path === path).length;
const SHOP = { placeId: "shop", name: "My Shop", rating: 4.1, reviews: 20 };

async function withWatch(kind: "own" | "competitor" = "own") {
  const user = await readyUser();
  const base = `/projects/${user.project.id}`;
  const watch = await user.api.ok("POST", `${base}/review-watches`, { place: SHOP, kind });
  await check(watch.id);
  return { ...user, base, watch };
}

describe("a project's own spending limit", () => {
  it("stops that project only, and an agent cannot raise it", async () => {
    const { api, project } = await readyUser();
    const other = await api.ok("POST", "/projects", { name: "Other" });
    await api.ok("PUT", `/projects/${project.id}/limit`, { monthlyLimitUsd: 0.05 });
    const look = (id: string, query: string) => api.post(`/projects/${id}/lookups/find_leads`, { query, pages: 1 });
    expect((await look(project.id, "plumber")).status).toBe(200);
    const refused = await look(project.id, "roofer");
    expect(refused.status).toBe(402);
    expect(refused.body.error).toMatchObject({ code: "budget_reached", message: expect.stringContaining("This project's") });
    expect((await look(other.id, "roofer")).status).toBe(200);
    await vi.waitFor(async () => expect(await api.ok("GET", `/projects/${project.id}/spend`)).toEqual({ monthUsd: 0.07, monthlyLimitUsd: 0.05 }));

    const { key } = await api.ok("POST", "/api-keys", { name: "agent" });
    const agent = client({ apiKey: key });
    expect((await agent.put(`/projects/${project.id}/limit`, { monthlyLimitUsd: null })).status).toBe(403);
    await agent.ok("PATCH", `/projects/${project.id}`, { name: "Renamed", monthlyLimitUsd: 999 });
    expect((await api.ok("GET", `/projects/${project.id}`)).monthlyLimitUsd).toBe(0.05);
    await api.ok("PUT", `/projects/${project.id}/limit`, { monthlyLimitUsd: null });
    expect((await look(project.id, "roofer")).body.ok).toBe(true);
  });

  it("holds for calls made together, along with the account's limit", async () => {
    const { api, project, userId } = await readyUser();
    const { getYep } = await import("../src/lib/yep");
    await api.ok("PUT", `/projects/${project.id}/limit`, { monthlyLimitUsd: 0.1 });
    await api.ok("PUT", "/settings/budget", { monthlyBudgetUsd: 0.2 });
    const mine = await getYep({ userId, projectId: project.id, feature: "test" });
    const loose = await getYep({ userId, feature: "test" });
    const done = async (calls: Promise<unknown>[]) => (await Promise.allSettled(calls)).filter((call) => call.status === "fulfilled").length;
    expect(await done([1, 2, 3].map(() => mine.maps.search({ query: "a" })))).toBe(2);
    expect(await done([1, 2].map(() => loose.maps.search({ query: "a" })))).toBe(1);
  });
});

describe("review watch", () => {
  it("brings in old reviews as read, then only news, and keeps what the user marked", async () => {
    const { api, base, watch } = await withWatch();
    expect((await api.ok("GET", `${base}/review-watches`))[0]).toMatchObject({ checking: false, unread: 0, kept: 20, rating: 3.4, totalReviews: 20, lastError: null, estimate: { run: { min: 0.01, max: 0.01 } } });
    const unanswered = await api.ok("GET", `${base}/reviews?status=unanswered`);
    expect(unanswered.total).toBe(19);
    const [first] = unanswered.reviews;
    await api.ok("POST", `${base}/reviews/status`, { ids: [first.id], status: "ignored" });

    const review = (reviewId: string, extra = {}) => ({ reviewId, rating: 1, text: "New\0 complaint", author: "Jo", localGuide: false, timestamp: new Date().toISOString(), reviewUrl: "javascript:alert(1)", ...extra });
    harness.fake.answers.set("/v1/maps/reviews", [{ rating: 3.1, totalReviews: 21, reviews: [review("fresh"), review(first.reviewId, { text: "Edited", ownerAnswer: "Sorry" })] }]);
    expect((await api.ok("POST", `/review-watches/${watch.id}/checks?dryRun=1`)).estimate).toEqual({ min: 0.01, max: 0.01 });
    await api.ok("POST", `/review-watches/${watch.id}/checks`);
    expect((await api.post(`/review-watches/${watch.id}/checks`)).status).toBe(409);
    await check(watch.id);
    const news = await api.ok("GET", `${base}/reviews?status=new`);
    expect(news.reviews).toMatchObject([{ text: "New complaint", business: "My Shop", url: null }]);
    expect((await api.ok("GET", `${base}/reviews?status=ignored`)).reviews).toMatchObject([{ text: "Edited", ownerAnswer: "Sorry" }]);

    const draft = await api.ok("POST", `${base}/reviews/${news.reviews[0].id}/reply`, { instructions: "Mention the new manager" });
    expect(draft).toMatchObject({ costUsd: 0.01, draft: expect.stringContaining("Thank you") });
    expect((await api.ok("GET", `${base}/reviews?status=new`)).reviews[0].draft).toBe(draft.draft);
  });

  it("runs on its schedule, says what went wrong, and lets go after a failure", async () => {
    const { api, base, watch } = await withWatch();
    const { dataDb, schema } = data;
    const due = () => dataDb.update(schema.reviewWatches).set({ nextRunAt: new Date(Date.now() - 60_000) }).where(eq(schema.reviewWatches.id, watch.id));
    const queued = () => harness.enqueued.filter((job) => job.name === "reviews.check" && (job.data as { watchId: string }).watchId === watch.id).length;
    const before = queued();
    await due();
    await run("scheduler.daily");
    await run("scheduler.daily");
    expect(queued() - before).toBe(1);
    harness.fake.failures.set("/v1/maps/reviews", [{ status: 402, code: "INSUFFICIENT_BALANCE" }]);
    await check(watch.id);
    expect((await api.ok("GET", `${base}/review-watches`))[0]).toMatchObject({ checking: false, lastError: expect.stringMatching(/credits/) });
    // Nothing claimed it, so a stray job buys nothing.
    const calls = paid("/v1/maps/reviews");
    await check(watch.id);
    expect(paid("/v1/maps/reviews")).toBe(calls);
  });

  it("does not call an old review news because it moved into the newest 50", async () => {
    const { api, base, watch } = await withWatch();
    const at = (daysAgo: number) => new Date(Date.now() - daysAgo * 86_400_000).toISOString();
    harness.fake.answers.set("/v1/maps/reviews", [{ reviews: [{ reviewId: "fresh", rating: 1, timestamp: at(0) }, { reviewId: "ancient", rating: 1, timestamp: at(1500) }] }]);
    await api.ok("POST", `/review-watches/${watch.id}/checks`);
    await check(watch.id);
    expect((await api.ok("GET", `${base}/reviews?status=new`)).reviews).toMatchObject([{ reviewId: "fresh" }]);
    expect((await api.ok("GET", `${base}/reviews`)).total).toBe(22);
  });

  it("pays once when two jobs wait for the same watch, and says when a check was lost", async () => {
    const { api, base, watch } = await withWatch();
    const { dataDb, schema } = data;
    const jobs = () => harness.enqueued.filter((job) => job.name === "reviews.check" && (job.data as { watchId: string }).watchId === watch.id).map((job) => job.data as { watchId: string; claim: string });
    await api.ok("POST", `/review-watches/${watch.id}/checks`);
    const old = new Date(Date.now() - 31 * 60_000);
    await dataDb.update(schema.reviewWatches).set({ checkingSince: old }).where(eq(schema.reviewWatches.id, watch.id));
    await api.ok("POST", `/review-watches/${watch.id}/checks`);
    const before = paid("/v1/maps/reviews");
    const second = jobs().at(-1)!;
    await Promise.all([run("reviews.check", { watchId: watch.id, claim: old.toISOString() }), run("reviews.check", second), run("reviews.check", second)]);
    expect(paid("/v1/maps/reviews") - before).toBe(1);

    await api.ok("POST", `/review-watches/${watch.id}/checks`);
    await dataDb.update(schema.reviewWatches).set({ checkingSince: old }).where(eq(schema.reviewWatches.id, watch.id));
    await run("maintenance.cleanup");
    expect((await api.ok("GET", `${base}/review-watches`))[0]).toMatchObject({ checking: false, lastError: expect.stringMatching(/Interrupted/) });
  });

  it("keeps businesses, reviews and replies to their owner", async () => {
    const { base, watch, api } = await withWatch("competitor");
    const [review] = (await api.ok("GET", `${base}/reviews`)).reviews;
    expect((await api.post(`${base}/reviews/${review.id}/reply`)).status).toBe(404); // a competitor's
    expect((await api.post(`${base}/review-watches`, { place: SHOP })).status).toBe(409);
    const { api: stranger } = await signUp();
    for (const reply of [await stranger.get(`${base}/reviews`), await stranger.get(`${base}/review-watches`), await stranger.post(`/review-watches/${watch.id}/checks`), await stranger.patch(`/review-watches/${watch.id}`, { schedule: "daily" }), await stranger.delete(`/review-watches/${watch.id}`)]) expect(reply.status).toBe(404);
  });
});

describe("email summary", () => {
  const Z = (iso: string) => new Date(iso);
  it("comes at 8 in the morning where the user is, also across clock changes and odd zones", () => {
    const { nextMorning } = summary;
    expect(nextMorning("daily", "UTC", Z("2027-01-01T07:59:00Z"))).toEqual(Z("2027-01-01T08:00:00Z"));
    expect(nextMorning("daily", "UTC", Z("2027-01-01T08:00:00Z"))).toEqual(Z("2027-01-02T08:00:00Z"));
    expect(nextMorning("weekly", "America/Chicago", Z("2027-01-01T12:00:00Z"))).toEqual(Z("2027-01-04T14:00:00Z"));
    expect(nextMorning("daily", "America/Chicago", Z("2027-03-13T15:00:00Z"))).toEqual(Z("2027-03-14T13:00:00Z"));
    expect(nextMorning("daily", "Asia/Kathmandu", Z("2027-01-01T12:00:00Z"))).toEqual(Z("2027-01-02T02:15:00Z"));
    expect(nextMorning("off", "UTC")).toBeNull();
  });

  it("says what is new once, and nothing when nothing is", async () => {
    const user = await withWatch();
    const { dataDb, db, schema } = data;
    await user.api.ok("PUT", "/settings/summary", { summary: "daily", zone: "America/Chicago" });
    expect((await user.api.put("/settings/summary", { summary: "daily", zone: "Mars/Base" })).status).toBe(400);
    const send = async () => {
      mails.length = 0;
      await run("summary.send", { userId: user.userId });
      return mails.filter((mail) => mail.to === user.email);
    };
    expect(await send()).toEqual([]);
    await dataDb.update(schema.placeReviews).set({ status: "new", createdAt: new Date(), text: "Bad\r\n\r\nBcc: all@example.com" }).where(eq(schema.placeReviews.reviewId, "rev0"));
    await user.api.ok("POST", `${user.base}/leads`, { leads: [{ placeId: "l", name: "L" }] });
    await dataDb.update(schema.leads).set({ nextContactOn: "2026-01-01" }).where(eq(schema.leads.projectId, user.project.id));

    // Due: claimed once, queued once.
    await db.update(schema.userSettings).set({ summaryNextAt: new Date(Date.now() - 1000) }).where(eq(schema.userSettings.userId, user.userId));
    await run("scheduler.daily");
    await run("scheduler.daily");
    expect(harness.enqueued.filter((job) => job.name === "summary.send" && (job.data as { userId: string }).userId === user.userId)).toHaveLength(1);

    const [mail] = await send();
    expect(mail?.subject).toBe("OpenReach: 1 to contact, 1 review");
    expect(mail?.text).toContain("1 person to contact: http://localhost:3300/p/");
    expect(mail?.text).toContain("  - My Shop, 2 of 5: Bad Bcc: all@example.com");
    expect(mail?.text).toContain("/settings#summary");
    await dataDb.update(schema.leads).set({ nextContactOn: null }).where(eq(schema.leads.projectId, user.project.id));
    expect(await send()).toEqual([]);
    // A failure is told once, and only for checks on a schedule.
    await dataDb.update(schema.reviewWatches).set({ lastError: "No credits", lastFailedAt: new Date() }).where(eq(schema.reviewWatches.id, user.watch.id));
    expect((await send())[0]?.subject).toBe("OpenReach: scheduled checks failed");
    expect(await send()).toEqual([]);
    await dataDb.update(schema.reviewWatches).set({ schedule: "manual", lastFailedAt: new Date() }).where(eq(schema.reviewWatches.id, user.watch.id));
    expect(await send()).toEqual([]);
    await user.api.ok("PUT", "/settings/summary", { summary: "off" });
    await dataDb.update(schema.placeReviews).set({ createdAt: new Date(Date.now() + 1000) }).where(eq(schema.placeReviews.reviewId, "rev0"));
    expect(await send()).toEqual([]);
  });
});

describe("trying out the summary", () => {
  it("works before anything is set, and leaves room for a password reset", async () => {
    const { api, project, email } = await readyUser();
    const { dataDb, schema } = data;
    await api.ok("POST", `/projects/${project.id}/leads`, { leads: [{ placeId: "l", name: "L" }] });
    await dataDb.update(schema.leads).set({ nextContactOn: "2026-01-01" }).where(eq(schema.leads.projectId, project.id));
    for (let i = 0; i < 5; i += 1) expect(await api.ok("POST", "/settings/summary/send")).toEqual({ result: "sent" });
    expect((await api.post("/settings/summary/send")).body.error).toMatchObject({ code: "too_many_emails" });
    const { sendMail } = await import("../src/lib/mail");
    mails.length = 0;
    await sendMail({ to: email, subject: "Reset", text: "x" });
    expect(mails).toHaveLength(1);
  });
});

describe("client reports", () => {
  const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
  const day = (ago: number) => new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10);

  it("counts the period and the one before, and leaves private things out", async () => {
    const { api, base, project } = await withWatch();
    const { dataDb, schema } = data;
    await api.ok("POST", `${base}/leads`, { leads: [1, 2, 3].map((i) => ({ placeId: `p${i}`, name: `Lead ${i}`, emails: ["secret@lead.example"] })) });
    const { leads } = await api.ok("GET", `${base}/leads?sort=name&order=asc`);
    await dataDb.update(schema.leads).set({ createdAt: new Date(Date.now() - 12 * 86_400_000), notes: "private note" }).where(eq(schema.leads.id, leads[0].id));
    for (let i = 0; i < 2; i += 1) await api.ok("POST", `${base}/contacts`, { leadId: leads[1].id, channel: "call", contactedOn: day(1), note: "private call" });
    const monitor = await api.ok("POST", `${base}/monitors`, { kind: "brand", terms: ["Acme"], schedule: "manual" });
    const mention = (url: string, extra = {}) => ({ monitorId: monitor.id, projectId: project.id, url, sourceId: "reddit", title: `About ${url}`, community: "r/plumbing", ...extra });
    await dataDb.insert(schema.mentions).values([
      mention("https://a.example", { status: "replied", sentiment: "positive", publishedAt: new Date() }),
      mention("https://b.example", { status: "ignored" }),
      mention("https://c.example", { publishedAt: new Date(Date.now() - 12 * 86_400_000) }),
      mention("https://d.example", { relevant: false }),
    ]);

    const report = await api.ok("POST", `${base}/reports`, { from: day(9), to: day(0), note: "A good month" });
    expect(report.data).toMatchObject({
      project: "Acme",
      mentions: { found: { now: 1, before: 1 }, replied: 1, positive: 1, negative: 0, places: [{ name: "Reddit", count: 1 }], top: [{ url: "https://a.example", place: "r/plumbing", on: day(0) }] },
      leads: { added: { now: 2, before: 1 }, contacted: { now: 1, before: 0 }, stages: { new: 2, contacted: 1 } },
      reviews: { own: [{ name: "My Shop", added: 4, answered: 1 }], competitors: [] },
      creators: { added: { now: 0, before: 0 } },
    });
    expect(JSON.stringify(report)).not.toMatch(/private|secret@|Customer \d/);
    expect((await api.post(`${base}/reports`, { from: day(0), to: day(5) })).status).toBe(400);
    expect((await api.post(`${base}/reports`, { from: "2020-01-01", to: day(0) })).status).toBe(400);
  });

  it("is private until shared, and the link dies when turned off", async () => {
    const { api, base, userId } = await withWatch();
    await api.ok("PUT", "/settings/report-brand", { name: "Pixel & Co", credit: false });
    await api.ok("PUT", "/settings/report-brand/logo", { image: PNG });
    expect((await api.put("/settings/report-brand/logo", { image: Buffer.from("<svg onload=alert(1)>").toString("base64") })).status).toBe(400);
    const report = await api.ok("POST", `${base}/reports`, { from: day(5), to: day(0), title: "January", sections: ["reviews"] });
    expect(report.link).toBeNull();

    const { key } = await api.ok("POST", "/api-keys", { name: "agent" });
    expect((await client({ apiKey: key }).patch(`/reports/${report.id}`, { shared: true })).status).toBe(403);
    const { link } = await api.ok("PATCH", `/reports/${report.id}`, { shared: true });
    const token = link.split("/r/")[1];
    const anyone = client({});
    const seen = await anyone.get(`/shared-reports/${token}`);
    expect(seen.body.data).toMatchObject({ title: "January", brand: { name: "Pixel & Co", credit: false, hasLogo: true }, data: { project: "Acme" } });
    expect(seen.headers["cache-control"]).toBe("no-store");
    expect(JSON.stringify(seen.body)).not.toContain(userId);
    expect((await anyone.request("GET", `/api/shared-reports/${token}/logo`)).headers).toMatchObject({ "content-type": "image/png", "x-content-type-options": "nosniff" });

    const { api: stranger } = await signUp();
    for (const reply of [await stranger.get(`/reports/${report.id}`), await stranger.patch(`/reports/${report.id}`, { shared: false }), await stranger.delete(`/reports/${report.id}`), await anyone.get("/shared-reports/short"), await anyone.get(`/shared-reports/${"A".repeat(43)}`)]) expect(reply.status).toBe(404);

    await api.ok("PATCH", `/reports/${report.id}`, { shared: false });
    expect((await anyone.get(`/shared-reports/${token}`)).status).toBe(404);
    expect((await api.ok("PATCH", `/reports/${report.id}`, { shared: true })).link).not.toBe(link);
  });
});
