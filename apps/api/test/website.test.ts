import { describe, expect, it } from "vitest";
import { parseWebsite, websiteDomain } from "../src/services/website";
import { client, readyUser } from "./client";
import { harness } from "./harness";

const paid = () => harness.fake.requests.filter((request) => request.path.startsWith("/v1/")).length;

describe("starting from a website", () => {
  it("prices it first, then suggests a project that can be created as it is", async () => {
    const { api } = await readyUser();
    const before = paid();
    expect(await api.ok("POST", "/projects/describe?dryRun=1", { website: "https://www.Acme.com/pricing" })).toEqual({ dryRun: true, estimate: { min: 0.02, max: null } });
    expect((await api.post("/projects/describe?maxCostUsd=0.01", { website: "acme.com" })).body.error?.code).toBe("cost_ceiling_exceeded");
    expect(paid()).toBe(before);
    const summary = await api.ok("POST", "/projects/describe", { website: "https://www.Acme.com/pricing" });
    expect(summary).toMatchObject({ domain: "acme.com", name: "Acme", keywords: ["plumber scheduling", "trade invoicing"], competitors: ["Jobber"], costUsd: 0.02, firstSearches: { creators: "plumbing", leads: { query: "plumber", place: null }, conversations: ["scheduling app for plumbers", "plumber invoicing"] } });
    const { costUsd: _, ...fields } = summary;
    const project = await api.ok("POST", "/projects", fields);
    expect((await api.ok("GET", `/projects/${project.id}`)).firstSearches).toEqual(summary.firstSearches);
    await api.ok("PATCH", `/projects/${project.id}`, { name: "Acme 2" });
    expect((await api.ok("GET", `/projects/${project.id}`)).firstSearches).toEqual(summary.firstSearches);
    await api.ok("PATCH", `/projects/${project.id}`, { firstSearches: null });
    expect((await api.ok("GET", `/projects/${project.id}`)).firstSearches).toBeNull();
  });

  it("refuses what is not a public website, and says so when a page cannot be used", async () => {
    for (const bad of ["localhost", "http://127.0.0.1/", "192.168.0.1", "[::1]", "acme", "-acme.com", "a b.com"]) expect(() => websiteDomain(bad), bad).toThrow(/website/);
    expect(websiteDomain("HTTPS://www.münchen.de/x")).toBe("xn--mnchen-3ya.de");
    const { api } = await readyUser();
    harness.fake.answers.set("/v1/scrape", [{ url: "x", statusCode: 200, markdown: "Loading" }]);
    expect((await api.post("/projects/describe", { website: "acme.com" })).body.error).toMatchObject({ code: "website_unreadable", message: expect.stringContaining("not enough text") });
    expect((await client({}).post("/projects/describe", { website: "acme.com" })).status).toBe(401);
  });

  it("checks every field of the model's answer", () => {
    expect(parseWebsite("Sorry, I cannot.", "acme.com")).toBeNull();
    expect(parseWebsite('{"description":"","keywords":["a"]}', "acme.com")).toBeNull();
    expect(parseWebsite('{"name":7,"description":"Does  things","keywords":["a","a",3,"b"],"competitors":"Jobber","leadQuery":{},"problems":null}', "acme.com")).toEqual({
      domain: "acme.com", name: "acme.com", description: "Does things", keywords: ["a", "b"], competitors: [], firstSearches: { creators: null, leads: null, conversations: [] },
    });
  });
});
