import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { dataDb, schema } from "../src/db";
import { plain } from "../src/lib/community";
import { getYep, unwrittenSpend } from "../src/lib/yep";
import { processLeadSearch } from "../src/services/lead-search";
import { processMonitorRun, searchRequest, startMonitorRun } from "../src/services/monitors";
import { readyUser } from "./client";
import { harness } from "./harness";

const SERP = "/v1/serp/google";
const MAPS = "/v1/maps/search";
const NO_CREDITS = { status: 402, code: "INSUFFICIENT_BALANCE" };
const DOWN = { status: 503, code: "UPSTREAM_ERROR" };
const mark = () => harness.fake.requests.length;
const callsTo = (path: string, from: number) => harness.fake.requests.slice(from).filter((r) => r.path === path);
/** Lets `ok` calls through, then fails the rest. */
const failAfter = (path: string, ok: number, failure: { status: number; code: string }) =>
  harness.fake.failures.set(path, [...Array.from({ length: ok }, () => undefined as never), ...Array.from({ length: 100 }, () => failure)]);

afterEach(() => {
  harness.fake.failures.clear();
  vi.useRealTimers();
});

const monitorRow = async (id: string) => (await dataDb.select().from(schema.monitors).where(eq(schema.monitors.id, id)))[0]!;
const runRow = async (id: string) => (await dataDb.select().from(schema.monitorRuns).where(eq(schema.monitorRuns.id, id)))[0]!;

async function monitorWith(body: object) {
  const user = await readyUser();
  const monitor = await user.api.ok("POST", `/projects/${user.project.id}/monitors`, { kind: "brand", terms: ["Acme"], schedule: "manual", ...body });
  const run = async () => {
    const { id } = await user.api.ok("POST", `/monitors/${monitor.id}/runs`);
    await processMonitorRun(id);
    return runRow(id);
  };
  return { ...user, monitor, run };
}

describe("text from community APIs", () => {
  it("decodes numeric entities and never yields a NUL, which Postgres refuses", () => {
    expect(plain("a&#x200B;b &#8217;s &#x27;q&#x27; &amp; &#0; &#xD800; \u0000 end")).toBe("a\u200Bb ’s 'q' & end");
    expect(plain("&#x1F600; &#nope; &unknown;")).toBe("😀 &#nope; &unknown;");
  });
});

describe("monitors", () => {
  it("fails when every search failed, and searches the same period again", async () => {
    const { monitor, run } = await monitorWith({ sources: ["quora"] });
    failAfter(SERP, 0, DOWN);
    expect(await run()).toMatchObject({ status: "failed", error: expect.stringMatching(/Every search failed/) });
    expect(await monitorRow(monitor.id)).toMatchObject({ lastRunAt: null, searchedUntil: {} });
  });

  it("moves only the sources it searched on to a later start", async () => {
    const { monitor, run } = await monitorWith({ sources: ["quora", "github"] });
    harness.fake.failures.set("/github/search/issues", [{ status: 403, code: "rate limited" }]);
    expect((await run()).status).toBe("completed");
    const after = await monitorRow(monitor.id);
    expect(Object.keys(after.searchedUntil!)).toEqual(["quora"]);
    const { sinceBySource } = searchRequest(after);
    expect(Date.now() - sinceBySource!.github!.getTime()).toBeGreaterThan(29 * 86_400_000);
    expect(Date.now() - sinceBySource!.quora!.getTime()).toBeLessThan(4 * 86_400_000);
  });

  it("starts over for new terms and gives an added source its first look back", async () => {
    const { api, monitor, run } = await monitorWith({ sources: ["quora"] });
    await run();
    await api.ok("PATCH", `/monitors/${monitor.id}`, { sources: ["quora", "reddit"] });
    expect(Object.keys((await monitorRow(monitor.id)).searchedUntil!)).toEqual(["quora"]);
    await api.ok("PATCH", `/monitors/${monitor.id}`, { terms: ["Acme", "acme.io"] });
    expect((await monitorRow(monitor.id)).searchedUntil).toEqual({});
  });

  it("keeps the mentions already paid for when credits run out", async () => {
    const { monitor, run } = await monitorWith({ sources: ["quora", "indiehackers", "devto", "linkedin", "producthunt"] });
    failAfter(SERP, 1, NO_CREDITS);
    const done = await run();
    expect(done).toMatchObject({ status: "failed", costUsd: 0.03 });
    expect(done.found).toBeGreaterThan(0);
    expect(await dataDb.select().from(schema.mentions).where(eq(schema.mentions.monitorId, monitor.id))).toHaveLength(done.found);
  });

  it("scores results a failed AI batch left over on the next run", async () => {
    const { monitor, run } = await monitorWith({ sources: ["hackernews"], aiScoring: true });
    harness.fake.failures.set("/v1/ai/chat", [DOWN]);
    await run();
    const pending = () => dataDb.select().from(schema.mentions).where(eq(schema.mentions.monitorId, monitor.id)).then((rows) => rows.filter((m) => m.aiPending).length);
    expect(await pending()).toBeGreaterThan(0);
    await run();
    expect(await pending()).toBe(0);
  });

  it("starts one run when two are asked for together", async () => {
    const { monitor, userId } = await monitorWith({ sources: ["quora"] });
    const row = await monitorRow(monitor.id);
    const results = await Promise.allSettled([startMonitorRun(row, userId, "manual"), startMonitorRun(row, userId, "schedule")]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  });

  it("stays under the ceiling with AI scoring on, retries included", async () => {
    const { api, project, monitor } = await monitorWith({ terms: ["sitedrop plainmiss"], sources: ["quora", "devto"], aiScoring: true });
    const { id } = await api.ok("POST", `/monitors/${monitor.id}/runs?maxCostUsd=0.1`);
    const before = mark();
    await processMonitorRun(id);
    // Two first tries, and one retry with what is left beside the AI pass.
    expect(callsTo(SERP, before)).toHaveLength(3);
    expect((await runRow(id)).costUsd).toBeLessThanOrEqual(0.1);
    const from = mark();
    await api.ok("POST", `/projects/${project.id}/lookups/brand_mentions?maxCostUsd=0.07`, { terms: ["sitedrop plainmiss"], sources: ["quora", "devto"], aiScoring: true });
    expect(callsTo(SERP, from)).toHaveLength(2);
  });

  it("refuses create-and-run above the ceiling before saving, and prices a run", async () => {
    const { api, project, monitor } = await monitorWith({ sources: ["quora"] });
    const refused = await api.post(`/projects/${project.id}/monitors?run=1&maxCostUsd=0.01`, { kind: "brand", terms: ["Acme"], sources: ["quora", "reddit"] });
    expect(refused.body.error?.code).toBe("cost_ceiling_exceeded");
    expect(await api.ok("GET", `/projects/${project.id}/monitors`)).toHaveLength(1);
    expect(await api.ok("POST", `/monitors/${monitor.id}/runs?dryRun=1`)).toMatchObject({ dryRun: true, estimate: { min: 0.03, max: 0.07 } });
  });
});

describe("lookups", () => {
  it("answers with the credits error, not an empty list, when nothing could be searched", async () => {
    const { api, project } = await readyUser();
    failAfter("/v1/reddit/search", 0, NO_CREDITS);
    expect((await api.post(`/projects/${project.id}/lookups/find_subreddits`, { topics: ["espresso"] })).body.error?.code).toBe("yepapi_no_credits");
  });

  it("does not cache a subreddit search that failed", async () => {
    const { api, project } = await readyUser();
    failAfter("/v1/reddit/search", 0, DOWN);
    expect((await api.ok("POST", `/projects/${project.id}/lookups/find_subreddits`, { topics: ["espresso"] })).data.warnings).not.toEqual([]);
    harness.fake.failures.clear();
    const second = await api.ok("POST", `/projects/${project.id}/lookups/find_subreddits`, { topics: ["espresso"] });
    expect(second.cached).toBe(false);
    expect(second.data.subreddits.length).toBeGreaterThan(0);
  });

  it("keeps the first page of places and the first search of creators when the next fails", async () => {
    const { api, project } = await readyUser();
    failAfter(MAPS, 1, DOWN);
    const leads = await api.ok("POST", `/projects/${project.id}/lookups/find_leads`, { query: "plumber", pages: 2 });
    expect(leads).toMatchObject({ costUsd: 0.07, data: { pages: 1, warnings: [expect.stringMatching(/first page/)] } });
    expect(leads.data.leads).toHaveLength(12);
    failAfter("/v1/youtube/search", 1, DOWN);
    const creators = await api.ok("POST", `/projects/${project.id}/lookups/find_creators`, { platform: "youtube", query: "espresso" });
    expect(creators.data.creators.length).toBeGreaterThan(0);
    expect(creators.data.notes[0]).toMatch(/YouTube video search did not finish/);
  });

  it("skips a malformed website instead of failing the whole batch", async () => {
    const { api, project } = await readyUser();
    const res = await api.ok("POST", `/projects/${project.id}/lookups/lead_emails`, { leads: [{ placeId: "bad", website: "http://" }, { placeId: "good", website: "https://ace.com" }] });
    expect(res.data.results.find((r: { placeId: string }) => r.placeId === "good").emails.length).toBeGreaterThan(0);
  });
});

describe("lead searches", () => {
  const start = async (user: Awaited<ReturnType<typeof readyUser>>, body: object = {}) => {
    const { id } = await user.api.ok("POST", `/projects/${user.project.id}/lead-searches`, { queries: ["plumber"], locations: ["Austin"], pages: 2, ...body });
    await processLeadSearch(id);
    return user.api.ok("GET", `/lead-searches/${id}`);
  };

  it("stores places Google repeats on a later page once", async () => {
    expect(await start(await readyUser())).toMatchObject({ status: "completed", found: 24, saved: 24 });
  });

  it("keeps the pages paid for when a later one fails", async () => {
    failAfter(MAPS, 1, NO_CREDITS);
    expect(await start(await readyUser())).toMatchObject({ status: "failed", found: 12, saved: 12, costUsd: 0.07 });
  });

  it("lists every match of a repeated search, also places saved before", async () => {
    const user = await readyUser();
    await start(user);
    const again = await start(user, { pages: 1 });
    expect((await user.api.ok("GET", `/projects/${user.project.id}/leads?searchId=${again.id}`)).total).toBe(12);
  });
});

describe("saving again", () => {
  it("accepts the same lead twice, adds emails, and moves on only untouched leads", async () => {
    const { api, project } = await readyUser();
    const path = `/projects/${project.id}/leads`;
    const lead = { placeId: "p1", name: "Ace", domain: "ace.com" };
    await api.ok("POST", path, { leads: [lead, lead] });
    await api.ok("POST", path, { leads: [{ ...lead, emails: ["hi@ace.com"] }], status: "to_contact" });
    const [saved] = (await api.ok("GET", path)).leads;
    expect(saved).toMatchObject({ emails: ["hi@ace.com"], status: "to_contact" });
    await api.ok("PATCH", `${path}/${saved.id}`, { status: "won" });
    await api.ok("POST", path, { leads: [lead], status: "to_contact" });
    expect((await api.ok("GET", path)).leads[0]).toMatchObject({ emails: ["hi@ace.com"], status: "won" });
    // It has an email already, so looking again is not paid for unless asked.
    expect((await api.ok("POST", `${path}/emails?dryRun=1`, { ids: [saved.id] })).leads).toBe(0);
    expect((await api.ok("POST", `${path}/emails?dryRun=1`, { ids: [saved.id], again: true })).leads).toBe(1);
  });
});

describe("monthly budget", () => {
  it("lets go of a call's reservation when the month changes while it runs", async () => {
    const { api, userId } = await readyUser();
    await api.ok("PUT", "/settings/budget", { monthlyBudgetUsd: 0.1 });
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-10-31T23:59:59Z") });
    const yep = await getYep({ userId, feature: "test" });
    const call = yep.maps.search({ query: "plumber", limit: 20 });
    // Reserved in October; the client below makes the November record while it is in flight.
    await new Promise((resolve) => setImmediate(resolve));
    vi.setSystemTime(new Date("2026-11-01T00:00:10Z"));
    await getYep({ userId, feature: "test" });
    await call;
    for (let i = 0; i < 50 && unwrittenSpend(userId) > 0; i++) await new Promise((resolve) => setTimeout(resolve, 10));
    vi.setSystemTime(new Date("2026-11-01T00:01:00Z"));
    // A leaked $0.07 on top of the spend itself would refuse this one.
    await expect(yep.maps.search({ query: "plumber", limit: 20 })).resolves.toBeTruthy();
  });
});

it("says why the AI check fails on an account that has never topped up, and keeps the results", async () => {
  const { api, project } = await readyUser();
  harness.fake.failures.set("/v1/ai/chat", Array.from({ length: 20 }, () => ({ status: 402, code: "NO_CREDITS" })));
  const res = await api.ok("POST", `/projects/${project.id}/lookups/find_conversations`, { problems: ["crm"], sources: ["hackernews"], aiScoring: true });
  harness.fake.failures.delete("/v1/ai/chat");
  expect(res.data.warnings.join(" ")).toMatch(/unlocks AI models after your first top-up/);
  expect(res.data.mentions.length).toBeGreaterThan(0);
});
