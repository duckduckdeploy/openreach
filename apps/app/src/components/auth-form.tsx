"use client";

import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { ApiError } from "@/lib/api";
import { inviteIn, signIn, signUp } from "@/lib/auth";
import { useSignInOptions } from "@/lib/hooks";
import { Button, ErrorNote, Field, Input } from "./ui";

export function AuthForm({ mode }: { mode: "sign-in" | "sign-up" }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  // Where to go after signing in, for example back to a connection request. Same-site paths only.
  const query = useSearchParams();
  const nextParam = query.get("next");
  // Same-site paths only, with no whitespace, control characters or backslashes: the URL parser
  // strips tabs and newlines, so "/\t/evil.com" would otherwise become "//evil.com".
  const next = nextParam && /^\/(?![/\\])[^\s\x00-\x1f\\]*$/.test(nextParam) ? nextParam : null;
  const [error, setError] = useState<unknown>(null);
  const [pending, setPending] = useState(false);
  /** The address a confirmation link was sent to. */
  const [confirming, setConfirming] = useState<string | null>(null);
  const isSignUp = mode === "sign-up";
  const closed = useSignInOptions().data?.signUp === false && !inviteIn(next);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const email = String(form.get("email") ?? "");
    const password = String(form.get("password") ?? "");
    setPending(true);
    setError(null);
    try {
      if (isSignUp) {
        const { token } = await signUp(String(form.get("name") ?? ""), email, password, next);
        if (!token) return setConfirming(email);
      } else await signIn(email, password, next);
      // Whatever this tab loaded for another account.
      queryClient.clear();
      router.replace(next ?? "/projects");
    } catch (caught) {
      if (caught instanceof ApiError && caught.code === "EMAIL_NOT_VERIFIED") return setConfirming(email);
      setError(caught);
      setPending(false);
    }
  }

  if (isSignUp && closed)
    return (
      <div className="space-y-2 rounded-lg border border-line bg-surface p-5 text-sm">
        <h1 className="font-display text-lg font-semibold">New accounts are turned off</h1>
        <p className="text-muted">Ask whoever runs this OpenReach to let you in.</p>
        <Link href="/sign-in" className="font-medium underline underline-offset-2">
          Sign in
        </Link>
      </div>
    );

  if (confirming)
    return (
      <div className="space-y-2 rounded-lg border border-line bg-surface p-5 text-sm">
        <h1 className="font-display text-lg font-semibold">Check your email</h1>
        <p className="text-muted">
          We sent a message to <span className="text-ink">{confirming}</span>. Open the link in it to confirm your address, then sign in. It can take a few
          minutes, and may be in your spam folder.
        </p>
        <p className="text-muted">Nothing there? Sign in with your password to get a new link.</p>
        <a href={`/sign-in${next ? `?next=${encodeURIComponent(next)}` : ""}`} className="inline-block font-medium underline underline-offset-2">
          Sign in
        </a>
      </div>
    );

  return (
    <form onSubmit={onSubmit} className="space-y-4 rounded-lg border border-line bg-surface p-5">
      <h1 className="font-display text-lg font-semibold">{isSignUp ? "Create your account" : "Sign in"}</h1>
      {!isSignUp && query.get("confirmed") && (
        <p role="status" className="rounded-md border border-line bg-sunken px-3 py-2 text-sm">
          {query.get("error") ? "That link has expired or is incomplete. Sign in to get a new one." : "Your email address is confirmed. Sign in to continue."}
        </p>
      )}
      {isSignUp && (
        <Field label="Name">
          <Input name="name" autoComplete="name" required maxLength={80} />
        </Field>
      )}
      <Field label="Email">
        <Input name="email" type="email" autoComplete="email" required />
      </Field>
      <Field label="Password" hint={isSignUp ? "At least 8 characters." : undefined}>
        <Input name="password" type="password" autoComplete={isSignUp ? "new-password" : "current-password"} required minLength={8} />
      </Field>
      <ErrorNote error={error} />
      <Button type="submit" variant="primary" loading={pending} className="w-full">
        {isSignUp ? "Create account" : "Sign in"}
      </Button>
      {!isSignUp && (
        <p className="text-center text-[13px]">
          <Link href="/forgot-password" className="text-muted underline underline-offset-2 hover:text-ink">
            Forgot your password?
          </Link>
        </p>
      )}
      {!closed && <p className="text-center text-[13px] text-muted">
        {isSignUp ? "Already have an account? " : "New here? "}
        <Link href={`${isSignUp ? "/sign-in" : "/sign-up"}${next ? `?next=${encodeURIComponent(next)}` : ""}`} className="font-medium text-ink underline underline-offset-2">
          {isSignUp ? "Sign in" : "Create an account"}
        </Link>
      </p>}
    </form>
  );
}
