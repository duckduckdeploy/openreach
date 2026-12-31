import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { APP_ORIGIN, client, getApp, readyUser, signUp } from "./client";

const mail = vi.hoisted(() => {
  process.env.SMTP_URL = "smtp://unused.example:25";
  return { sent: [] as { to: string; subject: string; text: string }[] };
});
vi.mock("nodemailer", () => ({ default: { createTransport: () => ({ sendMail: async (m: { to: string; subject: string; text: string }) => void mail.sent.push(m), close: () => {} }) } }));

const { dataDb, db, schema } = await import("../src/db");
const { env } = await import("../src/env");
const { createResetLink } = await import("../src/lib/auth");
const { sha256 } = await import("../src/lib/crypto");

const post = async (path: string, payload: object, cookie?: string) =>
  (await getApp()).inject({ method: "POST", url: `/api/auth${path}`, headers: { origin: APP_ORIGIN, ...(cookie ? { cookie } : {}) }, payload });
const signIn = (email: string, password: string) => post("/sign-in/email", { email, password });
const OLD = "correct horse battery";
const mailTo = (to: string) => mail.sent.filter((m) => m.to === to);
const linkIn = (text: string) => new URL(/http\S+/.exec(text)![0]);

afterEach(() => {
  env.SIGN_UP = "open";
});

describe("the sign-up switch", () => {
  it("lets the first account in when closed, and nobody after it", async () => {
    env.SIGN_UP = "closed";
    expect(await client({}).ok("GET", "/sign-in-options")).toEqual({ signUp: true, resetByEmail: true });
    const first = await signUp("Owner");
    expect(await client({}).ok("GET", "/sign-in-options")).toMatchObject({ signUp: false });
    const refused = await post("/sign-up/email", { name: "Stranger", email: "stranger@example.test", password: OLD });
    expect(refused.statusCode).toBe(403);
    expect(refused.json().message).toMatch(/turned off/);
    expect(await db.select().from(schema.user).where(eq(schema.user.email, "stranger@example.test"))).toHaveLength(0);
    expect((await signIn(first.email, OLD)).statusCode).toBe(200);
    // The refusal is the same for an address that has an account.
    const known = await post("/sign-up/email", { name: "Stranger", email: first.email, password: OLD });
    expect([known.statusCode, known.json()]).toEqual([refused.statusCode, refused.json()]);
  });
});

describe("confirming an email address", () => {
  const join = (email: string, password = OLD) => post("/sign-up/email", { name: "New", email, password, callbackURL: "/sign-in?confirmed=1&next=%2Foauth%2Fconsent%3Fid%3D1" });

  it("comes before the first sign-in, and the link leads back to where the visitor was going", async () => {
    const email = "new@example.test";
    const joined = await join(email);
    expect(joined.statusCode).toBe(200);
    expect(joined.json().token).toBeNull();
    expect(joined.headers["set-cookie"]).toBeUndefined();
    const early = await signIn(email, OLD);
    expect([early.statusCode, early.json().code]).toEqual([403, "EMAIL_NOT_VERIFIED"]);
    await vi.waitFor(() => expect(mailTo(email)).toHaveLength(2));

    const link = linkIn(mailTo(email)[0]!.text);
    expect(link.origin).toBe(APP_ORIGIN);
    const opened = await (await getApp()).inject({ method: "GET", url: link.pathname + link.search });
    expect(opened.statusCode).toBe(302);
    expect(opened.headers.location).toBe("/sign-in?confirmed=1&next=%2Foauth%2Fconsent%3Fid%3D1");
    expect(opened.headers["set-cookie"]).toBeUndefined();
    expect((await signIn(email, OLD)).statusCode).toBe(200);
  });

  it("sends nothing new for a wrong password", async () => {
    await join("quiet@example.test");
    await vi.waitFor(() => expect(mailTo("quiet@example.test")).toHaveLength(1));
    expect((await signIn("quiet@example.test", "not the password")).statusCode).toBe(401);
    expect(mailTo("quiet@example.test")).toHaveLength(1);
  });

  it("does not tell a visitor that an address has an account, but tells its owner", async () => {
    const { email } = await signUp();
    const [known, unknown] = [await join(email, "someone else's password"), await join("fresh@example.test")];
    const shape = (res: typeof known) => [res.statusCode, Object.keys(res.json()), Object.keys(res.json().user).sort(), res.json().token, res.json().user.emailVerified];
    expect(shape(known)).toEqual(shape(unknown));
    await vi.waitFor(() => expect(mailTo(email).at(-1)?.subject).toMatch(/already have/));
    expect((await signIn(email, OLD)).statusCode).toBe(200);
    expect((await signIn(email, "someone else's password")).statusCode).toBe(401);
  });

  it("a password reset confirms the address too", async () => {
    await join("reset@example.test");
    const token = new URL(await createResetLink("reset@example.test")).searchParams.get("token");
    expect((await post("/reset-password", { token, newPassword: "a brand new password" })).statusCode).toBe(200);
    expect((await signIn("reset@example.test", "a brand new password")).statusCode).toBe(200);
  });

  it("stops after a few emails to one address an hour", async () => {
    for (let i = 0; i < 8; i++) await join("flooded@example.test");
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(mailTo("flooded@example.test")).toHaveLength(5);
  });
});

describe("password reset", () => {
  it("emails a link that works once and signs out the old sessions", async () => {
    const { email, api } = await signUp();
    expect((await post("/request-password-reset", { email })).statusCode).toBe(200);
    await vi.waitFor(() => expect(mailTo(email).at(-1)?.subject).toMatch(/Reset/));
    const token = linkIn(mailTo(email).at(-1)!.text).searchParams.get("token")!;

    expect((await post("/reset-password", { token, newPassword: "a brand new password" })).statusCode).toBe(200);
    expect((await api.get("/me")).status).toBe(401);
    expect((await signIn(email, OLD)).statusCode).toBe(401);
    expect((await signIn(email, "a brand new password")).statusCode).toBe(200);
    expect((await post("/reset-password", { token, newPassword: "yet another password" })).statusCode).toBe(400);
  });

  it("cuts off API keys and connected apps too, and only that user's", async () => {
    const [mine, other] = [await signUp(), await signUp()];
    const keyOf = async (user: typeof mine) => (await user.api.ok<{ key: string }>("POST", "/api-keys", { name: "agent" })).key;
    const [key, otherKey] = [await keyOf(mine), await keyOf(other)];
    await db.insert(schema.oauthClients).values({ id: "app", name: "App", redirectUris: ["https://app.example/cb"] });
    const later = new Date(Date.now() + 3_600_000);
    await db.insert(schema.oauthTokens).values({ clientId: "app", userId: mine.userId, scope: "openreach", accessHash: sha256("oreach_at_mine"), refreshHash: sha256("refresh"), accessExpiresAt: later, refreshExpiresAt: later });
    expect((await client({ apiKey: "oreach_at_mine" }).get("/me")).status).toBe(200);

    const token = new URL(await createResetLink(mine.email)).searchParams.get("token");
    expect((await post("/reset-password", { token, newPassword: "a brand new password" })).statusCode).toBe(200);
    expect((await client({ apiKey: key }).get("/me")).status).toBe(401);
    expect((await client({ apiKey: "oreach_at_mine" }).get("/me")).status).toBe(401);
    expect((await client({ apiKey: otherKey }).get("/me")).status).toBe(200);
  });

  it("answers the same for an address without an account, and sends nothing", async () => {
    const { email } = await signUp();
    const sent = mail.sent.length;
    const known = await post("/request-password-reset", { email });
    const unknown = await post("/request-password-reset", { email: "nobody@example.test" });
    expect([unknown.statusCode, unknown.json()]).toEqual([known.statusCode, known.json()]);
    await vi.waitFor(() => expect(mail.sent.length).toBe(sent + 1));
  });

  it("makes a link from the command line, for installs without email", async () => {
    const { email } = await signUp();
    const link = new URL(await createResetLink(email.toUpperCase()));
    expect(link.origin + link.pathname).toBe(`${APP_ORIGIN}/reset-password`);
    expect((await post("/reset-password", { token: link.searchParams.get("token"), newPassword: "from the console" })).statusCode).toBe(200);
    expect((await signIn(email, "from the console")).statusCode).toBe(200);
    await expect(createResetLink("nobody@example.test")).rejects.toThrow(/not found/);
  });
});

describe("deleting an account", () => {
  it("needs the right password, then removes the user's data from both databases and nobody else's", async () => {
    const mine = await readyUser();
    const other = await readyUser();
    for (const user of [mine, other]) {
      await user.api.ok("POST", `/projects/${user.project.id}/lookups/find_leads`, { query: "plumber" });
      await user.api.ok("POST", `/projects/${user.project.id}/monitors`, { kind: "brand", terms: ["acme"], sources: ["hackernews"] });
    }
    const key = await mine.api.ok<{ key: string }>("POST", "/api-keys", { name: "agent" });

    expect((await post("/delete-user", { password: "wrong password" }, mine.cookie)).statusCode).toBe(400);
    expect((await mine.api.get("/me")).status).toBe(200);

    expect((await post("/delete-user", { password: OLD }, mine.cookie)).statusCode).toBe(200);
    expect((await mine.api.get("/me")).status).toBe(401);
    expect((await client({ apiKey: key.key }).get("/me")).status).toBe(401);
    const left = async (userId: string) => [
      (await db.select().from(schema.user).where(eq(schema.user.id, userId))).length,
      (await db.select().from(schema.userSettings).where(eq(schema.userSettings.userId, userId))).length,
      (await dataDb.select().from(schema.projects).where(eq(schema.projects.userId, userId))).length,
      (await dataDb.select().from(schema.apiCache).where(eq(schema.apiCache.userId, userId))).length,
    ];
    expect(await left(mine.userId)).toEqual([0, 0, 0, 0]);
    expect(await left(other.userId)).toEqual([1, 1, 1, 1]);
    expect(await dataDb.select().from(schema.monitors).where(eq(schema.monitors.projectId, mine.project.id))).toHaveLength(0);
  });
});
