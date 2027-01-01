"use client";

import type { MemberRole } from "@openreach/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { api } from "@/lib/api";
import { signOut } from "@/lib/auth";
import { useMe } from "@/lib/hooks";
import { Button, ErrorNote, Spinner } from "./ui";

type Invite = { project: string; by: string; byEmail: string; email: string; role: MemberRole };

/** An invitation to a project: who it is from, and a way in for the address it was sent to. */
export function InvitePage({ token }: { token: string }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const path = `/invites/${encodeURIComponent(token)}`;
  const invite = useQuery({ queryKey: ["invite", token], queryFn: () => api<Invite>(path), retry: false });
  const me = useMe();
  const accept = useMutation({
    mutationFn: () => api<{ projectId: string }>(`${path}/accept`, { method: "POST", body: {} }),
    onSuccess: ({ projectId }) => {
      void queryClient.invalidateQueries({ queryKey: ["projects"] });
      router.replace(`/p/${projectId}`);
    },
  });
  const switchAccount = useMutation({
    mutationFn: signOut,
    onSuccess: () => {
      queryClient.clear();
      router.replace(`/sign-in?next=${encodeURIComponent(`/invite/${token}`)}`);
    },
  });
  if (invite.isPending || me.isPending) return <Spinner />;
  const box = "space-y-3 rounded-lg border border-line bg-surface p-5 text-sm";
  if (!invite.data)
    return (
      <div className={box}>
        <h1 className="font-display text-lg font-semibold">This invitation does not work</h1>
        <ErrorNote error={invite.error} />
        <Link href="/projects" className="font-medium underline underline-offset-2">
          Go to your projects
        </Link>
      </div>
    );
  const { project, by, byEmail, email, role } = invite.data;
  const user = me.data?.user;
  const next = `?next=${encodeURIComponent(`/invite/${token}`)}`;
  return (
    <div className={box}>
      <h1 className="font-display text-lg font-semibold break-words">Join {project}</h1>
      <p className="break-words text-muted">
        {by} ({byEmail}) invited you to {role === "edit" ? "work in" : "look at"} this project.
      </p>
      {!user ? (
        <>
          <p className="break-words text-muted">
            Use an account for <span className="text-ink">{email}</span>.
          </p>
          <div className="flex flex-wrap gap-2">
            <Link href={`/sign-up${next}`} className="inline-flex h-9 items-center rounded-md border border-accent bg-accent px-3.5 font-medium text-accent-fg hover:bg-accent-hover">
              Create an account
            </Link>
            <Link href={`/sign-in${next}`} className="inline-flex h-9 items-center rounded-md border border-edge px-3.5 font-medium hover:border-faint">
              Sign in
            </Link>
          </div>
        </>
      ) : user.email.toLowerCase() === email ? (
        <Button variant="primary" loading={accept.isPending} onClick={() => accept.mutate()}>
          Join the project
        </Button>
      ) : (
        <>
          <p className="break-words text-muted">
            It was sent to <span className="text-ink">{email}</span>, and you are signed in as {user.email}.
          </p>
          <Button loading={switchAccount.isPending} onClick={() => switchAccount.mutate()}>
            Use another account
          </Button>
        </>
      )}
      <ErrorNote error={accept.error ?? switchAccount.error} />
    </div>
  );
}
