"use client";

import { useMutation } from "@tanstack/react-query";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { type ReactNode, useState } from "react";
import { requestPasswordReset, resetPassword } from "@/lib/auth";
import { useSignInOptions } from "@/lib/hooks";
import { Button, ErrorNote, Field, Input, Spinner } from "./ui";

const panel = "space-y-4 rounded-lg border border-line bg-surface p-5";

function Note({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className={`${panel} text-sm`}>
      <h1 className="font-display text-lg font-semibold">{title}</h1>
      <div className="space-y-2 text-muted">{children}</div>
      <Link href="/sign-in" className="inline-block font-medium underline underline-offset-2">
        Back to sign in
      </Link>
    </div>
  );
}

export function ForgotPassword() {
  const options = useSignInOptions();
  const [email, setEmail] = useState("");
  const send = useMutation({ mutationFn: () => requestPasswordReset(email.trim()) });
  if (options.isPending) return <Spinner />;
  if (options.data && !options.data.resetByEmail)
    return (
      <Note title="Reset your password">
        <p>This OpenReach does not send email. Ask whoever runs it for a reset link. If that is you, run this on the server:</p>
        <pre className="rounded-md border border-line bg-sunken p-3 font-mono text-xs break-words whitespace-pre-wrap text-ink">docker compose exec api node_modules/.bin/tsx scripts/reset-password.ts you@example.com</pre>
      </Note>
    );
  if (send.isSuccess)
    return (
      <Note title="Check your email">
        <p>If {email.trim()} has an account, a link to set a new password is on its way. It works for an hour.</p>
      </Note>
    );
  return (
    <form
      className={panel}
      onSubmit={(event) => {
        event.preventDefault();
        send.mutate();
      }}
    >
      <h1 className="font-display text-lg font-semibold">Reset your password</h1>
      <Field label="Email" hint="We send a link to set a new password.">
        <Input type="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} />
      </Field>
      <ErrorNote error={options.error ?? send.error} />
      <Button type="submit" variant="primary" loading={send.isPending} className="w-full">
        Send link
      </Button>
      <p className="text-center text-[13px]">
        <Link href="/sign-in" className="text-muted underline underline-offset-2 hover:text-ink">
          Back to sign in
        </Link>
      </p>
    </form>
  );
}

export function ResetPassword() {
  const token = useSearchParams().get("token");
  const [password, setPassword] = useState("");
  const save = useMutation({ mutationFn: () => resetPassword(token ?? "", password) });
  if (!token)
    return (
      <Note title="This link is incomplete">
        <p>Open the whole link you were sent, or ask for a new one.</p>
      </Note>
    );
  if (save.isSuccess)
    return (
      <Note title="Password changed">
        <p>You were signed out everywhere, and your API keys and connected apps were removed. Sign in with the new password, then connect your agents again in Settings.</p>
      </Note>
    );
  return (
    <form
      className={panel}
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate();
      }}
    >
      <h1 className="font-display text-lg font-semibold">Set a new password</h1>
      <Field label="New password" hint="At least 8 characters.">
        <Input type="password" autoComplete="new-password" required minLength={8} value={password} onChange={(event) => setPassword(event.target.value)} />
      </Field>
      <ErrorNote error={save.error} />
      <Button type="submit" variant="primary" loading={save.isPending} className="w-full">
        Save password
      </Button>
      {save.error && (
        <p className="text-center text-[13px]">
          <Link href="/forgot-password" className="text-muted underline underline-offset-2 hover:text-ink">
            Get a new link
          </Link>
        </p>
      )}
    </form>
  );
}
