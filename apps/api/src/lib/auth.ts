import { randomBytes } from "node:crypto";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { eq } from "drizzle-orm";
import { db, schema } from "../db";
import { env } from "../env";
import { deleteUserData, hasAccounts, revokeAccess } from "../services/account";
import { isInvited } from "../services/members";
import { notFound } from "./errors";
import { canSendMail, sendMail } from "./mail";

const appUrl = env.APP_URL.replace(/\/+$/, "");

/** The dashboard page that sets a new password. The token works once, for an hour. */
const resetPasswordUrl = (token: string) => `${appUrl}/reset-password?token=${encodeURIComponent(token)}`;

/** Not awaited: the time an email takes to send would tell a visitor whether the account exists. */
function mailLater(to: string, subject: string, text: string) {
  void sendMail({ to, subject, text }).catch((error: unknown) => console.error(`Could not send "${subject}":`, (error as Error).message));
}

/** Closed to everyone but the people invited to a project, who send their invitation along. */
const signUpClosed = async (email: unknown, headers: Headers | undefined) => env.SIGN_UP === "closed" && (await hasAccounts()) && !(await isInvited(headers?.get("x-openreach-invite"), email));
const closedError = () => new APIError("FORBIDDEN", { code: "SIGN_UP_CLOSED", message: "New accounts are turned off on this install" });

// The app proxies /api/* to this server, so auth cookies are first-party to APP_URL.
export const auth = betterAuth({
  baseURL: env.APP_URL,
  basePath: "/api/auth",
  secret: env.AUTH_SECRET,
  trustedOrigins: [env.APP_URL],
  database: drizzleAdapter(db, {
    provider: "pg",
    schema: {
      user: schema.user,
      session: schema.session,
      account: schema.account,
      verification: schema.verification,
    },
  }),
  emailAndPassword: {
    enabled: true,
    minPasswordLength: 8,
    // Whoever knew the old password is signed out.
    revokeSessionsOnPasswordReset: true,
    // So is anything they connected: API keys and apps would otherwise keep working.
    // The link reached the account's inbox (or came from whoever runs the install), so the address is confirmed.
    onPasswordReset: async ({ user }) => {
      await revokeAccess(user.id);
      await db.update(schema.user).set({ emailVerified: true }).where(eq(schema.user.id, user.id));
    },
    ...(canSendMail()
      ? {
          // Also makes sign-up answer the same whether or not the address has an account.
          requireEmailVerification: true,
          onExistingUserSignUp: async ({ user }: { user: { email: string } }) => {
            mailLater(
              user.email,
              "You already have an OpenReach account",
              `Someone, probably you, tried to create an OpenReach account with this address. It already has one.\n\nSign in: ${appUrl}/sign-in\nForgot your password? ${appUrl}/forgot-password\n\nIf this was not you, ignore this email. Nothing has changed.\n`,
            );
          },
          sendResetPassword: async ({ user, token }: { user: { email: string }; token: string }) => {
            mailLater(
              user.email,
              "Reset your OpenReach password",
              `Open this link within an hour to set a new password:\n\n${resetPasswordUrl(token)}\n\nIf you did not ask for this, ignore this email. Your password stays the same.\n`,
            );
          },
        }
      : {}),
  },
  ...(canSendMail()
    ? {
        emailVerification: {
          expiresIn: 60 * 60 * 24,
          // After the right password only: a new link for an account that was never confirmed.
          sendOnSignIn: true,
          // Confirming does not sign in: a link someone else made could put a visitor into that person's account.
          autoSignInAfterVerification: false,
          sendVerificationEmail: async ({ user, url }: { user: { email: string }; url: string }) => {
            mailLater(
              user.email,
              "Confirm your email for OpenReach",
              `Open this link within a day to confirm your email address, then sign in:\n\n${url}\n\nIf you did not create an OpenReach account, ignore this email.\n`,
            );
          },
        },
      }
    : {}),
  hooks: {
    // Before the library looks the address up: its answer would otherwise differ for one that has an account.
    before: createAuthMiddleware(async (ctx) => {
      if (ctx.path === "/sign-up/email" && (await signUpClosed(ctx.body?.email, ctx.headers))) throw closedError();
    }),
  },
  // Deleting an account needs the password (or a sign-in within the last day) and takes everything with it.
  user: { deleteUser: { enabled: true, beforeDelete: (user) => deleteUserData(user.id) } },
  databaseHooks: {
    user: {
      create: {
        before: async (user, ctx) => {
          // The website's free tools run as a built-in account under this domain (services/public-tools.ts).
          if (user.email.toLowerCase().endsWith("@openreach.invalid")) throw new APIError("BAD_REQUEST", { message: "Use a real email address" });
          if (await signUpClosed(user.email, ctx?.headers)) throw closedError();
          // Without a mail server nobody could confirm an address, and turning one on later must not lock these accounts out.
          if (!canSendMail()) return { data: { ...user, emailVerified: true } };
        },
      },
    },
  },
  session: { expiresIn: 60 * 60 * 24 * 30, updateAge: 60 * 60 * 24 },
  // Better Auth turns these on by itself only when NODE_ENV is production, which a source install may not set.
  // Sign-ups send email, so they are limited further.
  rateLimit: { enabled: env.NODE_ENV !== "test", customRules: { "/sign-up/email": { window: 600, max: 10 } } },
  // Sign-in rate limits key on the visitor's address. Behind an edge proxy that is the header it
  // sets (CLIENT_IP_HEADER); without one, every visitor would share a single bucket.
  ...(env.CLIENT_IP_HEADER ? { advanced: { ipAddress: { ipAddressHeaders: [env.CLIENT_IP_HEADER.toLowerCase()] } } } : {}),
});

/** A password reset link made by whoever runs the install (scripts/reset-password.ts), for installs that send no email. */
export async function createResetLink(email: string): Promise<string> {
  const [user] = await db.select({ id: schema.user.id }).from(schema.user).where(eq(schema.user.email, email.trim().toLowerCase())).limit(1);
  if (!user) throw notFound(`Account ${email}`);
  const token = randomBytes(24).toString("hex");
  const { internalAdapter } = await auth.$context;
  await internalAdapter.createVerificationValue({ identifier: `reset-password:${token}`, value: user.id, expiresAt: new Date(Date.now() + 3600_000) });
  return resetPasswordUrl(token);
}
