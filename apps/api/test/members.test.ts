import { readdirSync, readFileSync } from "node:fs";
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { env } from "../src/env";
import { APP_ORIGIN, type Client, client, getApp, readyUser, signUp } from "./client";
import { harness } from "./harness";

let data: typeof import("../src/db");
beforeAll(async () => {
  data = await import("../src/db");
});
const tokenOf = (link: string) => link.split("/").at(-1)!;

async function team(role: "edit" | "view") {
  const owner = await readyUser();
  const member = await signUp("Mia");
  const invited = await owner.api.ok("POST", `/projects/${owner.project.id}/members`, { email: member.email.toUpperCase(), role });
  await member.api.ok("POST", `/invites/${tokenOf(invited.link)}/accept`);
  return { owner, member, id: owner.project.id, memberId: invited.id as string };
}

/** Every route about one project, as written in the code, with who it is open to. */
const routes = readdirSync("src/routes").flatMap((file) =>
  [...readFileSync(`src/routes/${file}`, "utf8").matchAll(/app\.(get|post|put|patch|delete)(?:<[^\n]*>)?\(\s*"(\/[^"]+)",\s*(VIEW|EDIT)?/g)].map(([, method, url, open]) => ({ method: method!.toUpperCase() as "GET", url: url!, open })),
);
const aboutProject = routes.filter(({ url }) => /:(projectId|monitorId|runId|searchId|watchId|reportId|connectionId)/.test(url));

describe("who may use a project", () => {
  it("keeps every route the owner's unless it says otherwise", () => {
    expect(aboutProject.length).toBeGreaterThan(70);
    expect(aboutProject.filter(({ open }) => !open).map(({ method, url }) => `${method} ${url}`).sort()).toEqual([
      "DELETE /connections/:connectionId",
      "DELETE /projects/:projectId",
      "DELETE /projects/:projectId/members/:memberId",
      "DELETE /projects/:projectId/membership",
      "GET /connections/:connectionId/link",
      "GET /projects/:projectId/connections",
      "GET /projects/:projectId/members",
      "GET /projects/:projectId/spend",
      "PATCH /connections/:connectionId",
      "PATCH /projects/:projectId/members/:memberId",
      "POST /connections/:connectionId/test",
      "POST /projects/:projectId/connections",
      "POST /projects/:projectId/leads/hubspot",
      "POST /projects/:projectId/members",
      "PUT /projects/:projectId/limit",
    ]);
    // Looking never changes anything, and changing is never open to those who only look.
    for (const { method, url, open } of aboutProject) if (open) expect(`${open} ${method} ${url}`).toMatch(method === "GET" ? /^VIEW/ : /^EDIT/);
  });

  it("lets a viewer look at everything and change nothing, and a stranger neither", async () => {
    const { owner, member, id } = await team("view");
    const monitor = await owner.api.ok("POST", `/projects/${id}/monitors`, { kind: "brand", terms: ["Acme"], schedule: "manual" });
    const run = await owner.api.ok("POST", `/monitors/${monitor.id}/runs`);
    const { id: watchId } = await owner.api.ok("POST", `/projects/${id}/review-watches`, { place: { placeId: "place-1", name: "Acme" }, kind: "own", schedule: "manual" });
    const report = await owner.api.ok("POST", `/projects/${id}/reports`, { from: "2026-12-01", to: "2026-12-31" });
    const search = await owner.api.ok("POST", `/projects/${id}/lead-searches`, { queries: ["plumber"], locations: ["Austin"] });
    const other = "00000000-0000-4000-8000-000000000000";
    const fill = (url: string) =>
      url
        .replace(":projectId", id)
        .replace(":monitorId", monitor.id)
        .replace("monitor-runs/:runId", `monitor-runs/${run.id}`)
        .replace(":searchId", search.id)
        .replace(":watchId", watchId)
        .replace(":reportId", report.id)
        .replace(/:\w+/g, other);
    const { api: stranger } = await signUp();
    const before = harness.enqueued.length;
    for (const { method, url, open } of aboutProject) {
      // No lead check exists here, so there is no project behind that address.
      if (url.startsWith("/lead-checks/")) continue;
      const path = `/api${fill(url)}`;
      if (!url.endsWith("/membership")) expect([404, 403], `stranger ${method} ${url}`).toContain((await stranger.request(method, path, method === "GET" ? undefined : {})).status);
      if (url.endsWith("/membership")) continue;
      const reply = await member.api.request(method, path, method === "GET" ? undefined : {});
      if (open === "EDIT") expect(reply.body.error, `viewer ${method} ${url}`).toMatchObject({ code: "view_only" });
      else if (!open) expect(reply.status, `viewer ${method} ${url}`).toBe(404);
      // 400 and 404: this call named no lead or an unknown one.
      else expect([200, 400, 404], `viewer ${method} ${url}`).toContain(reply.status);
    }
    expect(harness.enqueued.length).toBe(before);
    for (const path of [`/projects/${id}`, `/projects/${id}/leads`, `/projects/${id}/mentions`, `/monitors/${monitor.id}`, `/monitor-runs/${run.id}`, `/lead-searches/${search.id}`, `/reports/${report.id}`]) expect((await member.api.get(path)).status, path).toBe(200);
  });

  it("lets a colleague work with the owner's key and limits, in that project only", async () => {
    const { owner, member, id } = await team("edit");
    const second = await owner.api.ok("POST", "/projects", { name: "Private" });
    expect(await member.api.ok("GET", "/projects")).toEqual([expect.objectContaining({ id, role: "edit", sharedBy: "Tester" })]);
    expect(await member.api.ok("GET", `/projects/${id}`)).toMatchObject({ role: "edit" });
    expect(JSON.stringify(await member.api.ok("GET", `/projects/${id}`))).not.toContain(owner.userId);
    expect((await owner.api.ok("GET", `/projects/${id}`)).role).toBe("owner");

    const monitor = await member.api.ok("POST", `/projects/${id}/monitors?run=1`, { kind: "brand", terms: ["Acme"], schedule: "manual" });
    expect(harness.enqueued.at(-1)).toMatchObject({ name: "monitor.run" });
    expect((await owner.api.get(`/monitors/${monitor.id}`)).status).toBe(200);

    for (const reply of [await member.api.get(`/projects/${second.id}`), await member.api.get(`/projects/${second.id}/leads`), await member.api.delete(`/projects/${id}`), await member.api.put(`/projects/${id}/limit`, { monthlyLimitUsd: 999 }), await member.api.post(`/projects/${id}/members`, { email: "x@example.test", role: "edit" })]) expect(reply.status).toBe(404);
    const report = await member.api.ok("POST", `/projects/${id}/reports`, { from: "2026-12-01", to: "2026-12-31" });
    expect((await member.api.ok("GET", `/reports/${report.id}`)).canShare).toBe(false);
    await member.api.ok("PATCH", `/reports/${report.id}`, { note: "Good month" });
    await owner.api.ok("PATCH", `/reports/${report.id}`, { shared: true });
    expect(await member.api.ok("GET", `/projects/${id}/reports`)).toEqual([expect.objectContaining({ shared: true, link: null })]);
    expect((await member.api.patch(`/reports/${report.id}`, { note: "Mine" })).status).toBe(403);
    expect((await member.api.delete(`/reports/${report.id}`)).status).toBe(403);
    await owner.api.ok("PATCH", `/reports/${report.id}`, { shared: false });
    expect((await member.api.patch(`/reports/${report.id}`, { shared: true })).status).toBe(403);
    // The owner's account stays closed: these are the member's own.
    expect((await member.api.ok("GET", "/me")).settings.hasYepapiKey).toBe(false);
    expect(await member.api.ok("GET", "/api-keys")).toEqual([]);

    const { key } = await member.api.ok("POST", "/api-keys", { name: "agent" });
    expect((await client({ apiKey: key }).get(`/projects/${id}/leads`)).status).toBe(200);
  });

  it("ends at once when removed, downgraded or left", async () => {
    const { owner, member, id, memberId } = await team("edit");
    const patch = () => member.api.patch(`/projects/${id}`, { description: "x" });
    expect((await patch()).status).toBe(200);
    await owner.api.ok("PATCH", `/projects/${id}/members/${memberId}`, { role: "view" });
    expect((await patch()).status).toBe(403);
    await owner.api.ok("DELETE", `/projects/${id}/members/${memberId}`);
    expect((await member.api.get(`/projects/${id}`)).status).toBe(404);
    expect(await member.api.ok("GET", "/projects")).toEqual([]);

    const again = await team("view");
    expect((await again.owner.api.delete(`/projects/${again.id}/membership`)).status).toBe(404);
    await again.member.api.ok("DELETE", `/projects/${again.id}/membership`);
    expect((await again.member.api.get(`/projects/${again.id}`)).status).toBe(404);
  });
});

describe("the owner's account", () => {
  it("shows a member neither what it looked up elsewhere, nor its limits, nor its ID", async () => {
    const { owner, member, id } = await team("edit");
    const other = await owner.api.ok("POST", "/projects", { name: "Private" });
    const body = { query: "plumber" };
    const url = (project: string) => `/projects/${project}/lookups/find_leads`;
    expect((await owner.api.ok("POST", url(other.id), body)).cached).toBe(false);
    expect((await owner.api.ok("POST", `${url(id)}?cachedOnly=1`, body)).cached).toBe(true);
    expect(await member.api.ok("POST", `${url(id)}?cachedOnly=1`, body)).toMatchObject({ notCached: true });

    const search = await member.api.ok("POST", `/projects/${id}/lead-searches`, { queries: ["plumber"], locations: ["Austin"] });
    expect(JSON.stringify([search, await member.api.ok("GET", `/projects/${id}/lead-searches`)])).not.toContain(owner.userId);
    expect(new Date(search.createdAt).getFullYear()).toBeGreaterThan(2020);
    expect((await member.api.post(`/projects/${id}/lead-searches`, { queries: ["roofer"], locations: ["Austin"] })).status).toBe(409);
    await owner.api.ok("POST", `/projects/${other.id}/lead-searches`, { queries: ["roofer"], locations: ["Austin"] });

    await owner.api.ok("DELETE", "/settings/yepapi-key");
    expect((await member.api.post(url(id), { query: "roofer" })).body.error).toMatchObject({ code: "owner_cannot_pay" });
  });
});

describe("invitations", () => {
  it("work once, for the invited address, until replaced or expired", async () => {
    const { api, project, email } = await readyUser();
    const path = `/projects/${project.id}/members`;
    const guest = await signUp("Guest");
    const { api: other } = await signUp();
    expect((await api.post(path, { email, role: "edit" })).status).toBe(400);
    const first = await api.ok("POST", path, { email: guest.email, role: "view" });
    const second = await api.ok("POST", path, { email: guest.email, role: "edit" });
    expect(second).toMatchObject({ id: first.id, emailed: false, joined: false });
    const nobody: Client = client({});
    expect((await nobody.get(`/invites/${tokenOf(first.link)}`)).status).toBe(404);
    expect(await nobody.ok("GET", `/invites/${tokenOf(second.link)}`)).toEqual({ project: "Acme", by: "Tester", byEmail: email, email: guest.email, role: "edit" });
    expect(JSON.stringify(await api.ok("GET", path))).not.toContain("oken");

    const accept = `/invites/${tokenOf(second.link)}/accept`;
    expect((await nobody.post(accept)).status).toBe(401);
    expect((await other.post(accept)).body.error).toMatchObject({ code: "wrong_account" });
    const { dataDb, schema } = data;
    await dataDb.update(schema.projectMembers).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(schema.projectMembers.id, first.id));
    expect((await guest.api.post(accept)).status).toBe(404);
    await dataDb.update(schema.projectMembers).set({ expiresAt: new Date(Date.now() + 60_000) }).where(eq(schema.projectMembers.id, first.id));
    expect(await guest.api.ok("POST", accept)).toEqual({ projectId: project.id, role: "edit" });
    expect((await guest.api.post(accept)).status).toBe(404);
    expect((await api.post(path, { email: guest.email, role: "view" })).status).toBe(409);
    expect(await api.ok("GET", path)).toEqual([expect.objectContaining({ email: guest.email, name: "Guest", joined: true, role: "edit" })]);
  });

  it("let only the invited address make an account on a closed install", async () => {
    const { api, project } = await readyUser();
    const { link } = await api.ok("POST", `/projects/${project.id}/members`, { email: "new.person@example.test", role: "edit" });
    // Only who runs the install may let new people in.
    const first = (await data.db.select({ id: data.schema.account.userId }).from(data.schema.account).orderBy(data.schema.account.createdAt).limit(1))[0]!.id;
    const owns = (userId: string) => data.dataDb.update(data.schema.projects).set({ userId }).where(eq(data.schema.projects.id, project.id));
    const open = env.SIGN_UP;
    (env as { SIGN_UP: string }).SIGN_UP = "closed";
    const join = async (email: string, invite?: string) =>
      (await (await getApp()).inject({ method: "POST", url: "/api/auth/sign-up/email", headers: { origin: APP_ORIGIN, ...(invite ? { "x-openreach-invite": invite } : {}) }, payload: { name: "New", email, password: "correct horse battery" } })).statusCode;
    try {
      expect(await join("new.person@example.test")).toBe(403);
      expect(await join("someone.else@example.test", tokenOf(link))).toBe(403);
      expect(await join("new.person@example.test", tokenOf(link))).toBe(403);
      await owns(first);
      expect(await join("new.person@example.test", tokenOf(link))).toBe(200);
    } finally {
      (env as { SIGN_UP: string }).SIGN_UP = open;
    }
  });
});
