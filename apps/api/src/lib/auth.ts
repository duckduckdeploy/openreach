import { randomBytes } from "node:crypto";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError } from "better-auth/api";
import { eq } from "drizzle-orm";
import { db, schema } from "../db";
import { env } from "../env";
import { deleteUserData, hasAccounts, revokeAccess } from "../services/account";
import { notFound } from "./errors";
import { canSendMail, sendMail } from "./mail";

/** The dashboard page that sets a new password. The token works once, for an hour. */
const resetPasswordUrl = (token: string) => `${env.APP_URL.replace(/\/+$/, "")}/reset-password?token=${encodeURIComponent(token)}`;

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
    onPasswordReset: ({ user }) => revokeAccess(user.id),
    ...(canSendMail()
      ? {
          // Not awaited: the time an email takes to send would tell a visitor that the account exists.
          sendResetPassword: async ({ user, token }: { user: { email: string }; token: string }) => {
            void sendMail({
              to: user.email,
              subject: "Reset your OpenReach password",
              text: `Open this link within an hour to set a new password:\n\n${resetPasswordUrl(token)}\n\nIf you did not ask for this, ignore this email. Your password stays the same.\n`,
            }).catch((error: unknown) => console.error("Could not send a password reset email:", (error as Error).message));
          },
        }
      : {}),
  },
  // Deleting an account needs the password (or a sign-in within the last day) and takes everything with it.
  user: { deleteUser: { enabled: true, beforeDelete: (user) => deleteUserData(user.id) } },
  databaseHooks: {
    user: {
      create: {
        before: async (user) => {
          // The website's free tools run as a built-in account under this domain (services/public-tools.ts).
          if (user.email.toLowerCase().endsWith("@openreach.invalid")) throw new APIError("BAD_REQUEST", { message: "Use a real email address" });
          if (env.SIGN_UP === "closed" && (await hasAccounts())) throw new APIError("FORBIDDEN", { code: "SIGN_UP_CLOSED", message: "New accounts are turned off on this install" });
        },
      },
    },
  },
  session: { expiresIn: 60 * 60 * 24 * 30, updateAge: 60 * 60 * 24 },
  // Better Auth turns these on by itself only when NODE_ENV is production, which a source install may not set.
  rateLimit: { enabled: env.NODE_ENV !== "test" },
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
