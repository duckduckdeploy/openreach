import { DrizzleQueryError, eq } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  process.env.CLIENT_IP_HEADER = "x-test-ip";
});

const { dataDb, db, schema } = await import("../src/db");
const { plain, searchApi } = await import("../src/lib/community");
const { MAX_MONITORS } = await import("../src/lib/limits");
const { safeError } = await import("../src/lib/log");
const { errorMessage } = await import("../src/lib/yep");
const { visitorOf } = await import("../src/routes/public-tools");
const { APP_ORIGIN, client, getApp, readyUser } = await import("./client");
const { sha256 } = await import("../src/lib/crypto");

describe("text written by strangers", () => {
  it("is cleaned in no time, whatever it holds", () => {
    const start = performance.now();
    plain("<".repeat(65_536));
    plain("<a".repeat(40_000));
    expect(performance.now() - start).toBeLessThan(250);
    expect(plain("<p>Hello <b>there</b></p> 1 < 2")).toBe("Hello there 1 < 2");
  });
});

describe("what one account may store", () => {
  it("keeps only known fields of saved leads and creators, shortened", async () => {
    const { api, project } = await readyUser();
    const lead = { placeId: "p1", name: "Ace", topReview: "x".repeat(9000), hours: ["Mon 9-5"], status: "OPERATIONAL", latitude: 30.1, junk: "y".repeat(50_000) };
    await api.ok("POST", `/projects/${project.id}/leads`, { leads: [lead] });
    const [saved] = (await api.ok("GET", `/projects/${project.id}/leads`)).leads;
    expect(saved.data).toMatchObject({ placeId: "p1", hours: ["Mon 9-5"], status: "OPERATIONAL", latitude: 30.1 });
    expect(saved.data.topReview).toHaveLength(2000);
    expect(saved.data).not.toHaveProperty("junk");

    const creator = { platform: "youtube", id: "c1", handle: "ada", url: "https://youtube.com/@ada", avgViews: 1200, emails: ["ada@ada.dev"], recent: [{ id: "v", url: "https://youtu.be/v", title: "Hi", views: 5, likes: 1, comments: 0, publishedAt: null, junk: 1 }], junk: "y" };
    await api.ok("POST", `/projects/${project.id}/creators`, { creators: [creator] });
    const [row] = (await api.ok("GET", `/projects/${project.id}/creators`)).creators;
    expect(row).toMatchObject({ avgViews: 1200, emails: ["ada@ada.dev"] });
    expect(row.data.recent).toEqual([{ id: "v", url: "https://youtu.be/v", title: "Hi", views: 5, likes: 1, comments: 0, publishedAt: null }]);
    expect(row.data).not.toHaveProperty("junk");
  });

  it("limits context notes and monitors", async () => {
    const { api, project } = await readyUser();
    expect((await api.patch(`/projects/${project.id}`, { context: { notes: "x".repeat(30_000) } })).body.error?.message).toMatch(/20 KB/);
    await api.ok("PATCH", `/projects/${project.id}`, { context: { notes: "short" } });

    const monitor = { projectId: project.id, kind: "brand" as const, name: "m", terms: ["m"], sources: ["hackernews"] };
    await dataDb.insert(schema.monitors).values(Array.from({ length: MAX_MONITORS }, () => monitor) as never);
    const refused = await api.post(`/projects/${project.id}/monitors`, { kind: "brand", terms: ["one more"], sources: ["hackernews"] });
    expect([refused.status, refused.body.error?.code]).toEqual([409, "limit_reached"]);
  });
});

describe("shared free searches", () => {
  it("gives each user a daily share, and answers a repeat from memory", async () => {
    const calls = vi.spyOn(globalThis, "fetch");
    await searchApi("stackexchange", "same question", { userId: "a" });
    await searchApi("stackexchange", "same question", { userId: "a" });
    expect(calls).toHaveBeenCalledTimes(1);
    calls.mockRestore();
    for (let i = 1; i < 60; i++) await searchApi("stackexchange", `question ${i}`, { userId: "a" });
    await expect(searchApi("stackexchange", "one too many", { userId: "a" })).rejects.toThrow(/share of today/);
    await expect(searchApi("stackexchange", "one too many", { userId: "b" })).resolves.toBeInstanceOf(Array);
  });
});

describe("other people's data", () => {
  it("does not filter leads by someone else's search", async () => {
    const [mine, other] = [await readyUser(), await readyUser()];
    const search = await other.api.ok("POST", `/projects/${other.project.id}/lead-searches`, { queries: ["plumber"], locations: ["Austin, TX"] });
    expect((await other.api.get(`/projects/${other.project.id}/leads?searchId=${search.id}`)).status).toBe(200);
    expect((await mine.api.get(`/projects/${mine.project.id}/leads?searchId=${search.id}`)).status).toBe(404);
  });

  it("lets a connected app work but not delete or list keys", async () => {
    const { api, project, userId } = await readyUser();
    await db.insert(schema.oauthClients).values({ id: "app", name: "App", redirectUris: ["https://app.example/cb"] });
    const later = new Date(Date.now() + 3_600_000);
    await db.insert(schema.oauthTokens).values({ clientId: "app", userId, scope: "openreach", accessHash: sha256("oreach_at_x"), refreshHash: sha256("r"), accessExpiresAt: later, refreshExpiresAt: later });
    const connected = client({ apiKey: "oreach_at_x" });
    expect((await connected.get("/projects")).status).toBe(200);
    expect((await connected.delete(`/projects/${project.id}`)).status).toBe(403);
    expect((await connected.get("/api-keys")).status).toBe(403);
    expect((await api.get(`/projects/${project.id}`)).status).toBe(200);
  });

  it("keeps the built-in account's address for itself", async () => {
    const res = await (await getApp()).inject({ method: "POST", url: "/api/auth/sign-up/email", headers: { origin: APP_ORIGIN }, payload: { name: "x", email: "Public-Tools@openreach.invalid", password: "correct horse battery" } });
    expect(res.statusCode).toBe(400);
  });
});

describe("visitors and logs", () => {
  it("counts an IPv6 network as one visitor", () => {
    const of = (ip: string) => visitorOf({ headers: { "x-test-ip": ip }, ip: "10.0.0.1" } as never);
    expect(of("2001:db8:1:2:aaaa::1")).toBe(of("2001:0db8:0001:0002:ffff:1:2:3"));
    expect(of("2001:db8:1:2::1")).not.toBe(of("2001:db8:1:3::1"));
    expect(of("2001:db8::1")).toBe("2001:db8:0:0::/64");
    expect(of("::ffff:203.0.113.7")).toBe("203.0.113.7");
    expect(of("203.0.113.7")).toBe("203.0.113.7");
  });

  it("keeps query values out of logs and messages", async () => {
    const error = await db.select().from(schema.apiKeys).where(eq(schema.apiKeys.id, "secret-value")).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(DrizzleQueryError);
    const wrapped = new DrizzleQueryError("select $1", ["secret-hash"], new Error("connection lost"));
    const safe = safeError(wrapped) as Error;
    expect(`${safe.message} ${safe.stack} ${JSON.stringify(safe)}`).not.toContain("secret-hash");
    expect(safe.message).toContain("connection lost");
    expect(errorMessage(wrapped)).toBe("OpenReach could not read or save data");
  });
});
