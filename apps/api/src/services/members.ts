import { randomBytes } from "node:crypto";
import type { MemberRole } from "@openreach/shared";
import { and, asc, count, desc, eq, gt, inArray, isNull } from "drizzle-orm";
import { dataDb, db, schema } from "../db";
import { env } from "../env";
import { sha256 } from "../lib/crypto";
import { AppError, badRequest, conflict, notFound } from "../lib/errors";
import { canSendMail, sendMail } from "../lib/mail";

type Member = typeof schema.projectMembers.$inferSelect;
type Project = typeof schema.projects.$inferSelect;

const MAX_PER_PROJECT = 50;
const INVITE_DAYS = 14;
/** Invitation emails one account may cause in a day: they go to addresses the account only names. */
const EMAILS_A_DAY = 20;
const m = schema.projectMembers;

const people = async (ids: string[]) =>
  new Map((ids.length ? await db.select({ id: schema.user.id, name: schema.user.name, email: schema.user.email }).from(schema.user).where(inArray(schema.user.id, ids)) : []).map((user) => [user.id, user]));

const view = (member: Member, name: string | null = null) => ({
  id: member.id,
  email: member.email,
  name,
  role: member.role,
  joined: member.userId !== null,
  expiresAt: member.userId ? null : member.expiresAt,
  createdAt: member.createdAt,
});

export async function listMembers(projectId: string) {
  const rows = await dataDb.select().from(m).where(eq(m.projectId, projectId)).orderBy(asc(m.createdAt));
  const users = await people(rows.flatMap((row) => row.userId ?? []));
  return rows.map((row) => view(row, row.userId ? (users.get(row.userId)?.name ?? null) : null));
}

const mailed = new Map<string, number>();
let mailedDay = 0;
function mayMail(userId: string): boolean {
  const day = Math.floor(Date.now() / 86_400_000);
  if (day !== mailedDay) mailed.clear();
  mailedDay = day;
  const sent = mailed.get(userId) ?? 0;
  if (sent >= EMAILS_A_DAY) return false;
  mailed.set(userId, sent + 1);
  return true;
}

/** Invites an address, or replaces its unused invitation. The link is returned either way: the owner can send it. */
export async function invite(owner: { id: string; email: string }, project: Project, input: { email: string; role: MemberRole }) {
  const email = input.email.toLowerCase();
  if (email === owner.email.toLowerCase()) throw badRequest("This project is already yours");
  const token = randomBytes(32).toString("base64url");
  const values = { role: input.role, tokenHash: sha256(token), expiresAt: new Date(Date.now() + INVITE_DAYS * 86_400_000) };
  const member = await dataDb.transaction(async (tx) => {
    // Locked, so invitations made together cannot pass the limit.
    await tx.select({ id: schema.projects.id }).from(schema.projects).where(eq(schema.projects.id, project.id)).for("update");
    const [row] = await tx.select({ n: count() }).from(m).where(eq(m.projectId, project.id));
    const [known] = await tx.select().from(m).where(and(eq(m.projectId, project.id), eq(m.email, email))).limit(1);
    if (known?.userId) throw conflict(`${email} is already in this project`);
    if (known) {
      const [renewed] = await tx.update(m).set(values).where(and(eq(m.id, known.id), isNull(m.userId))).returning();
      if (!renewed) throw conflict(`${email} has just joined this project`);
      return renewed;
    }
    if ((row?.n ?? 0) >= MAX_PER_PROJECT) throw new AppError(409, "limit_reached", `A project can have ${MAX_PER_PROJECT} people.`);
    return (await tx.insert(m).values({ projectId: project.id, email, ...values }).returning())[0]!;
  });
  const link = `${env.APP_URL.replace(/\/+$/, "")}/invite/${token}`;
  let emailed = false;
  if (canSendMail() && mayMail(owner.id)) {
    // Nothing the inviter wrote goes in, so this cannot carry an advertisement to strangers.
    emailed = await sendMail({
      kind: "invitation",
      to: email,
      subject: "You are invited to an OpenReach project",
      text: `${owner.email} invited you to a project in OpenReach.\n\nOpen this link within ${INVITE_DAYS} days to see it and join, with an account for this address:\n\n${link}\n\nIf you do not know them, ignore this email. Nothing happens until you accept.\n`,
    }).then(
      () => true,
      (error: unknown) => {
        console.error("Could not send an invitation:", (error as Error).message);
        return false;
      },
    );
  }
  return { ...view(member), link, emailed };
}

export async function changeMember(projectId: string, memberId: string, role: MemberRole) {
  const [row] = await dataDb.update(m).set({ role }).where(and(eq(m.id, memberId), eq(m.projectId, projectId))).returning();
  if (!row) throw notFound("Person");
  return view(row);
}

export async function removeMember(projectId: string, memberId: string) {
  const [row] = await dataDb.delete(m).where(and(eq(m.id, memberId), eq(m.projectId, projectId))).returning({ id: m.id });
  if (!row) throw notFound("Person");
}

export async function leaveProject(userId: string, projectId: string) {
  const [row] = await dataDb.delete(m).where(and(eq(m.userId, userId), eq(m.projectId, projectId))).returning({ id: m.id });
  if (!row) throw notFound("Project");
}

/** Whoever made the install's first account, and so runs it. */
async function firstAccount() {
  const [row] = await db.select({ id: schema.account.userId }).from(schema.account).orderBy(asc(schema.account.createdAt)).limit(1);
  return row?.id;
}

async function openInvite(token: string) {
  const [row] = /^[A-Za-z0-9_-]{43}$/.test(token)
    ? await dataDb
        .select({ member: m, project: schema.projects })
        .from(m)
        .innerJoin(schema.projects, eq(schema.projects.id, m.projectId))
        .where(and(eq(m.tokenHash, sha256(token)), isNull(m.userId), gt(m.expiresAt, new Date())))
        .limit(1)
    : [];
  return row;
}

const gone = () => new AppError(404, "invite_not_found", "This invitation has been used, replaced or has expired. Ask for a new one.");

/** What the person holding an invitation link may see before joining. */
export async function inviteDetails(token: string) {
  const found = await openInvite(token);
  if (!found) throw gone();
  const owner = (await people([found.project.userId])).get(found.project.userId);
  return { project: found.project.name, by: owner?.name ?? "Someone", byEmail: owner?.email ?? "", email: found.member.email, role: found.member.role };
}

/** Joins the project. Only an account with the invited address may. Without a mail server addresses are not checked, so there the link alone is the key. */
export async function acceptInvite(user: { id: string; email: string }, token: string) {
  const found = await openInvite(token);
  if (!found) throw gone();
  if (found.member.email !== user.email.toLowerCase()) throw new AppError(403, "wrong_account", `This invitation is for ${found.member.email}. Sign in with that address to accept it.`);
  const [joined] = await dataDb
    .update(m)
    .set({ userId: user.id, tokenHash: null, acceptedAt: new Date() })
    .where(and(eq(m.id, found.member.id), eq(m.tokenHash, sha256(token)), isNull(m.userId)))
    .returning();
  if (!joined) throw gone();
  return { projectId: joined.projectId, role: joined.role };
}

/** Lets an address make an account on an install closed to new ones. Only the install's first account can: people let in could otherwise let in anyone. */
export async function isInvited(token: string | null | undefined, email: unknown): Promise<boolean> {
  const found = token && typeof email === "string" ? await openInvite(token) : undefined;
  return found?.member.email === (email as string)?.trim().toLowerCase() && found?.project.userId === (await firstAccount());
}

/** Projects others share with the user, with who owns them. */
export async function sharedProjects(userId: string) {
  const rows = await dataDb.select({ project: schema.projects, role: m.role }).from(m).innerJoin(schema.projects, eq(schema.projects.id, m.projectId)).where(eq(m.userId, userId)).orderBy(desc(schema.projects.createdAt));
  const owners = await people([...new Set(rows.map((row) => row.project.userId))]);
  return rows.map((row) => ({ ...row, owner: owners.get(row.project.userId)?.name ?? null }));
}
