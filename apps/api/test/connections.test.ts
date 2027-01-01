import { createHmac } from "node:crypto";
import { createServer } from "node:http";
import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Reply } from "../src/lib/outbound";
import { client, readyUser, signUp } from "./client";
import { harness } from "./harness";

const sent = vi.hoisted(() => [] as { url: string; body: string; headers: Record<string, string> }[]);
const replies = vi.hoisted(() => [] as (Reply | Error)[]);
vi.mock("../src/lib/outbound", async (original) => ({
  ...(await original<typeof import("../src/lib/outbound")>()),
  postJson: async (url: URL | string, body: string, options: { headers?: Record<string, string> } = {}) => {
    sent.push({ url: String(url), body, headers: options.headers ?? {} });
    const reply = replies.shift() ?? { status: 200, text: "ok", retryAfter: null };
    if (reply instanceof Error) throw reply;
    return reply;
  },
}));

const SLACK = "https://hooks.slack.com/services/T0/B0/secretpart";
const answer = (status: number, json: unknown = {}): Reply => ({ status, text: JSON.stringify(json), retryAfter: null });
let data: typeof import("../src/db");
let service: typeof import("../src/services/connections");
beforeAll(async () => {
  for (const job of ["connections", "monitors", "reviews"]) await import(`../src/jobs/${job}.ts`);
  data = await import("../src/db");
  service = await import("../src/services/connections");
});
beforeEach(() => {
  sent.length = 0;
  replies.length = 0;
});
const run = (name: string, payload: unknown) => harness.jobs.get(name)!(payload, { info: () => {}, error: console.error });
const lastJob = (name: string) => harness.enqueued.findLast((job) => job.name === name)!.data;

describe("addresses users type in", () => {
  it("only reach public servers over https", async () => {
    const { isPublicAddress, webhookUrl } = await vi.importActual<typeof import("../src/lib/outbound")>("../src/lib/outbound");
    for (const bad of ["127.0.0.1", "10.1.2.3", "172.31.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1", "::1", "::", "fe80::1", "fd00::1", "::ffff:127.0.0.1", "::ffff:7f00:1", "64:ff9b::7f00:1", "2002:7f00:1::", "2001:db8::1", "nonsense"]) expect(isPublicAddress(bad), bad).toBe(false);
    for (const good of ["1.1.1.1", "172.32.0.1", "2606:4700::1111"]) expect(isPublicAddress(good), good).toBe(true);
    for (const bad of ["http://example.com", "https://127.0.0.1/x", "https://2130706433/", "https://0x7f.1/", "https://[::1]/", "https://localhost/", "https://db.internal/", "https://example.com:5432/", "https://user:pass@example.com/", "ftp://example.com", "x"]) expect(() => webhookUrl(bad), bad).toThrow();
    expect(webhookUrl(" https://example.com/hook?a=1 ").href).toBe("https://example.com/hook?a=1");
  });

  it("refuse a name that leads to a private address, at the moment of connecting", async () => {
    const { publicLookup } = await vi.importActual<typeof import("../src/lib/outbound")>("../src/lib/outbound");
    const { get } = await import("node:http");
    let hits = 0;
    const server = createServer((_request, response) => {
      hits += 1;
      response.end();
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as { port: number };
    const visit = (lookup?: never) => new Promise<string>((resolve) => get({ host: "localhost", port, family: 4, lookup }, () => resolve("connected")).on("error", (error) => resolve(error.message)));
    expect(await visit()).toBe("connected");
    expect(await visit(publicLookup as never)).toBe("That address is not public");
    expect(hits).toBe(1);
    server.close();
  });
});

describe("telling a channel what is new", () => {
  it("posts to Slack and a signed webhook after a run, once, without handing out the addresses", async () => {
    const { api, project } = await readyUser();
    const base = `/projects/${project.id}`;
    const slack = await api.ok("POST", `${base}/connections`, { kind: "slack", url: SLACK });
    const hook = await api.ok("POST", `${base}/connections`, { kind: "webhook", url: "https://example.com/hook", events: ["reviews"] });
    expect(hook.signingKey).toMatch(/^whsec_/);
    const listed = JSON.stringify(await api.ok("GET", `${base}/connections`));
    expect(listed).not.toMatch(/secretpart|whsec_|Enc|tokenHash/);

    const monitor = await api.ok("POST", `${base}/monitors?run=1`, { kind: "brand", terms: ["Acme"], sources: ["hackernews"], schedule: "manual" });
    const before = harness.enqueued.length;
    await run("monitor.run", lastJob("monitor.run"));
    const jobs = harness.enqueued.slice(before).filter((job) => job.name === "connection.send");
    expect(jobs.map((job) => (job.data as { connectionId: string }).connectionId)).toEqual([slack.id]);
    await run("connection.send", jobs[0]!.data);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.url).toBe(SLACK);
    expect(JSON.parse(sent[0]!.body)).toMatchObject({ unfurl_links: false, text: expect.stringMatching(/^\*\d+ new mentions?\* in Acme\n• </) });

    // Nothing new, nothing said.
    await api.ok("POST", `/monitors/${monitor.id}/runs`);
    const again = harness.enqueued.length;
    await run("monitor.run", lastJob("monitor.run"));
    expect(harness.enqueued.slice(again).filter((job) => job.name === "connection.send")).toEqual([]);

    expect(await api.ok("POST", `/connections/${hook.id}/test`)).toEqual({ sent: true, problem: null });
    const { body, headers } = sent.at(-1)!;
    const [, at, mark] = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(headers["x-openreach-signature"]!)!;
    expect(mark).toBe(createHmac("sha256", hook.signingKey).update(`${at}.${body}`).digest("hex"));
    expect(JSON.parse(body)).toMatchObject({ event: "test", project: { name: "Acme" } });
  });

  it("keeps strangers' words harmless in Slack", () => {
    const text = JSON.parse(service.slackBody({ event: "reviews", project: { id: "1", name: "A & B" }, title: "1 new review", count: 7, items: [{ title: "<!channel> hi\n*Fake* <https://evil.example|click>", url: "https://x.example/a|b>c", detail: "" }, { title: "No link", url: "javascript:alert(1)", detail: "1 of 5" }], link: "https://app.example/p/1" })).text;
    expect(text).toContain("A &amp; B");
    expect(text).toContain("<https://x.example/a%7Cb%3Ec|&lt;!channel&gt; hi *Fake* &lt;https://evil.example|click&gt;>");
    expect(text).not.toContain("javascript");
    expect(text).toContain("and 5 more");
    const search = service.slackBody({ event: "lead_search", project: { id: "1", name: "A" }, title: "Lead search finished: 40 of 120 businesses fit", count: 40, items: [{ title: "Dentists", url: null, detail: "" }], link: "https://app.example/p/1" });
    expect(search).not.toContain("more");
  });

  it("tries again after a server error, not after a refusal, and stops for good in the end", async () => {
    const { api, project } = await readyUser();
    const { id } = await api.ok("POST", `/projects/${project.id}/connections`, { kind: "slack", url: SLACK });
    const { dataDb, schema } = data;
    const row = async () => (await dataDb.select().from(schema.connections).where(eq(schema.connections.id, id)))[0]!;
    const news = service.testNews(project as never);
    replies.push(new Error("reset"), answer(503), answer(200));
    expect(await service.deliver(await row(), news, [0, 0])).toEqual({ problem: null });
    sent.length = 0;
    replies.push({ status: 404, text: "no_service", retryAfter: null });
    expect(await service.deliver(await row(), news, [0, 0])).toEqual({ problem: "Answered 404", answer: "no_service" });
    expect(sent).toHaveLength(1);
    for (let i = 0; i < 10; i += 1) await service.recordDelivery(id, "Answered 404");
    expect(await row()).toMatchObject({ active: false, failures: 10 });
    sent.length = 0;
    await service.sendNews(id, news);
    expect(sent).toEqual([]);
    expect(await api.ok("PATCH", `/connections/${id}`, { active: true })).toMatchObject({ active: true, failures: 0, lastError: null });
  });

  it("is set up by the signed-in user only, and belongs to them", async () => {
    const { api, project } = await readyUser();
    const path = `/projects/${project.id}/connections`;
    const { id } = await api.ok("POST", path, { kind: "slack", url: SLACK });
    const { key } = await api.ok("POST", "/api-keys", { name: "agent" });
    const agent = client({ apiKey: key });
    for (const reply of [await agent.post(path, { kind: "slack", url: SLACK }), await agent.patch(`/connections/${id}`, { active: false }), await agent.delete(`/connections/${id}`), await agent.post(`/connections/${id}/test`), await agent.get(`/connections/${id}/link`)]) expect(reply.status).toBe(403);
    const { api: stranger } = await signUp();
    for (const reply of [await stranger.get(path), await stranger.patch(`/connections/${id}`, { active: false }), await stranger.delete(`/connections/${id}`), await stranger.post(`/connections/${id}/test`)]) expect(reply.status).toBe(404);
    expect((await api.post(path, { kind: "slack", url: "https://example.com/services/x" })).status).toBe(400);
    expect((await api.post(path, { kind: "webhook", url: "https://10.0.0.1/" })).status).toBe(400);
  });
});

describe("live CSV link", () => {
  it("shows the list as it is now, safe to open in a spreadsheet, until it is removed", async () => {
    const { api, project } = await readyUser();
    await api.ok("POST", `/projects/${project.id}/leads`, { leads: [{ placeId: "a", name: '=HYPERLINK("http://evil.example")', phone: "+1 512 555 0100", address: "1 Main St, Austin" }] });
    const feed = await api.ok("POST", `/projects/${project.id}/connections`, { kind: "feed", list: "leads" });
    const path = new URL(feed.link).pathname;
    const anyone = client({});
    const reply = await anyone.request("GET", path);
    expect(reply.headers).toMatchObject({ "content-type": "text/csv; charset=utf-8", "cache-control": "no-store" });
    const body = typeof reply.body === "string" ? reply.body : JSON.stringify(reply.body);
    expect(body).toContain("'=HYPERLINK");
    expect(body).toContain("'+1 512 555 0100");
    expect(body).toContain("1 Main St, Austin");
    expect((await api.ok("GET", `/connections/${feed.id}/link`)).link).toBe(feed.link);
    await api.ok("DELETE", `/connections/${feed.id}`);
    expect((await anyone.request("GET", path)).status).toBe(404);
    const { loggedUrl } = await import("../src/lib/log");
    expect(loggedUrl(path)).toMatch(/^\/api\/feeds\/[\w-]{6}…$/);
  });
});

describe("HubSpot", () => {
  const none = { added: 0, already: 0, unconfirmed: 0, refused: 0, left: 0 };
  it("adds what is missing, leaves what is there, and never adds a lead twice", async () => {
    const { api, project } = await readyUser();
    const base = `/projects/${project.id}`;
    const site = (id: string) => ({ placeId: id, name: id.toUpperCase(), website: `https://${id}.example`, domain: `${id}.example` });
    await api.ok("POST", `${base}/leads`, { leads: [site("old"), site("new"), { placeId: "nosite", name: "No Site" }] });
    const { leads } = await api.ok("GET", `${base}/leads`);
    const ids = leads.map((lead: { id: string }) => lead.id);
    expect((await api.post(`${base}/leads/hubspot`, { ids })).body.error).toMatchObject({ code: "hubspot_not_connected" });

    replies.push(answer(401));
    expect((await api.post(`${base}/connections`, { kind: "hubspot", token: "pat-na1-wrong-key" })).body.error).toMatchObject({ code: "hubspot_key_invalid" });
    replies.push(answer(200, { results: [] }));
    const hubspot = await api.ok("POST", `${base}/connections`, { kind: "hubspot", token: "pat-na1-right-key" });
    expect(hubspot).toMatchObject({ hint: "…-key" });
    expect(JSON.stringify(hubspot)).not.toContain("right");

    sent.length = 0;
    replies.push(
      answer(200, { results: [{ id: "11", properties: { domain: "old.example" } }] }),
      answer(201, { results: [{ id: "13", properties: { name: "No Site", domain: null } }, { id: "12", properties: { name: "NEW", domain: "new.example" } }] }),
    );
    expect(await api.ok("POST", `${base}/leads/hubspot`, { ids })).toEqual({ ...none, added: 2, already: 1 });
    expect(sent.map((call) => call.url)).toEqual([expect.stringMatching(/\/search$/), expect.stringMatching(/\/batch\/create$/)]);
    expect(sent[0]!.headers.authorization).toBe("Bearer pat-na1-right-key");
    const created = JSON.parse(sent[1]!.body).inputs.map((input: { properties: { name: string } }) => input.properties.name);
    expect(created.sort()).toEqual(["NEW", "No Site"]);
    sent.length = 0;
    expect(await api.ok("POST", `${base}/leads/hubspot`, { ids })).toEqual({ ...none, already: 3 });
    expect(sent).toEqual([]);

    // Another account knows nothing of the first one's companies: those with and without a website are looked for, then added.
    await api.ok("DELETE", `/connections/${hubspot.id}`);
    replies.push(answer(200, { results: [] }));
    await api.ok("POST", `${base}/connections`, { kind: "hubspot", token: "pat-na1-other-key" });
    replies.push(answer(200, { results: [] }), answer(200, { results: [] }), answer(201, { results: ids.map((id: string, i: number) => ({ id: String(20 + i), objectWriteTraceId: id })) }));
    expect(await api.ok("POST", `${base}/leads/hubspot`, { ids })).toEqual({ ...none, added: 3 });
  });

  it("does not add twice what HubSpot never confirmed, and looks for it first", async () => {
    const { api, project } = await readyUser();
    const base = `/projects/${project.id}`;
    await api.ok("POST", `${base}/leads`, { leads: [{ placeId: "a", name: "No Site", address: "1 Main St" }] });
    replies.push(answer(200, { results: [] }));
    await api.ok("POST", `${base}/connections`, { kind: "hubspot", token: "pat-na1-right-key" });
    const ids = (await api.ok("GET", `${base}/leads`)).leads.map((lead: { id: string }) => lead.id);
    replies.push(new Error("timeout"));
    expect((await api.post(`${base}/leads/hubspot`, { ids })).status).toBe(502);
    sent.length = 0;
    expect(await api.ok("POST", `${base}/leads/hubspot`, { ids })).toEqual({ ...none, unconfirmed: 1 });
    expect(sent).toEqual([]);
    await data.dataDb.update(data.schema.leads).set({ hubspotSentAt: new Date(Date.now() - 11 * 60_000) }).where(eq(data.schema.leads.id, ids[0]));
    replies.push(answer(200, { results: [{ id: "9", properties: { name: "no site", address: "1 Main St" } }] }));
    expect(await api.ok("POST", `${base}/leads/hubspot`, { ids })).toEqual({ ...none, already: 1 });
    expect(sent.map((call) => call.url)).toEqual([expect.stringMatching(/\/search$/)]);
  });

  it("makes one company of branches with one website, sets a refused lead aside, and runs once at a time", async () => {
    const { api, project } = await readyUser();
    const base = `/projects/${project.id}`;
    replies.push(answer(200, { results: [] }));
    const { id } = await api.ok("POST", `${base}/connections`, { kind: "hubspot", token: "pat-na1-right-key" });
    await api.ok("POST", `${base}/leads`, { leads: [{ placeId: "a", name: "A North", website: "https://www.a.example/north" }, { placeId: "b", name: "A South", domain: "https://A.example/" }, { placeId: "c", name: "Bad", website: "https://www.facebook.com/bad" }] });
    const { leads } = await api.ok("GET", `${base}/leads`);
    const ids = leads.map((lead: { id: string }) => lead.id);
    await data.dataDb.update(data.schema.connections).set({ busyUntil: new Date(Date.now() + 60_000) }).where(eq(data.schema.connections.id, id));
    expect((await api.post(`${base}/leads/hubspot`, { ids })).status).toBe(409);
    await data.dataDb.update(data.schema.connections).set({ busyUntil: null }).where(eq(data.schema.connections.id, id));
    sent.length = 0;
    replies.push(answer(200, { results: [] }), answer(400), answer(201, { results: [{ id: "31", properties: { domain: "a.example", name: "A North" } }, { id: "31", properties: { domain: "a.example", name: "A South" } }] }), answer(400));
    expect(await api.ok("POST", `${base}/leads/hubspot`, { ids })).toEqual({ ...none, added: 1, already: 1, refused: 1 });
    expect(JSON.parse(sent[0]!.body).filterGroups[0].filters[0].values).toEqual(["a.example"]);
    const inputs = JSON.parse(sent[1]!.body).inputs;
    expect(inputs).toHaveLength(2);
    expect(inputs.find((input: { properties: { name: string } }) => input.properties.name === "Bad").properties.domain).toBeUndefined();
  });
});
