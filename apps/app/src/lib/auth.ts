import type { SummarySchedule } from "@openreach/shared";
import { api } from "./api";

export type Me = {
  user: { id: string; email: string; name: string };
  settings: { hasYepapiKey: boolean; yepapiKeyHint: string | null; yepapiKeyCheckedAt: string | null; monthlyBudgetUsd: number | null; summary: SummarySchedule; summaryNextAt: string | null; canEmail: boolean };
  /** This install's agent endpoint and docs, for the agent setup prompt. */
  links?: { mcpUrl: string; docsUrl: string };
};

/** Where the link in a confirmation email ends up; `next` is the page to open after signing in. */
const afterConfirming = (next: string | null) => `/sign-in?confirmed=1${next ? `&next=${encodeURIComponent(next)}` : ""}`;

export const signIn = (email: string, password: string, next: string | null) =>
  api("/auth/sign-in/email", { method: "POST", body: { email, password, callbackURL: afterConfirming(next) } });

/** The invitation someone is signing up for, which also lets them in where new accounts are turned off. */
export const inviteIn = (next: string | null) => /^\/invite\/([\w-]{43})$/.exec(next ?? "")?.[1];

/** `token` is null when the address has to be confirmed by email first. */
export const signUp = (name: string, email: string, password: string, next: string | null) =>
  api<{ token: string | null }>("/auth/sign-up/email", { method: "POST", body: { name, email, password, callbackURL: afterConfirming(next) }, headers: inviteIn(next) ? { "x-openreach-invite": inviteIn(next)! } : undefined });

/** What this install offers on the sign-in pages. */
export type SignInOptions = { signUp: boolean; resetByEmail: boolean };

export const requestPasswordReset = (email: string) => api("/auth/request-password-reset", { method: "POST", body: { email } });

export const resetPassword = (token: string, newPassword: string) => api("/auth/reset-password", { method: "POST", body: { token, newPassword } });

export const deleteAccount = (password: string) => api("/auth/delete-user", { method: "POST", body: { password } });

export const signOut = () => api("/auth/sign-out", { method: "POST", body: {} });
