"use client";

import { MEMBER_ROLE_LABELS, MEMBER_ROLES, type MemberRole } from "@openreach/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, LogOut, Trash2, UserPlus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ConfirmDialog } from "@/components/kit";
import { Badge, Button, Card, CardHeader, ErrorNote, Field, Input, Select } from "@/components/ui";
import { api, dateOnly } from "@/lib/api";
import { type Project, useMe } from "@/lib/hooks";

type Member = { id: string; email: string; name: string | null; role: MemberRole; joined: boolean; expiresAt: string | null };

function RoleSelect({ value, onChange, label, disabled }: { value: MemberRole; onChange: (role: MemberRole) => void; label: string; disabled?: boolean }) {
  return (
    <Select value={value} onChange={(event) => onChange(event.target.value as MemberRole)} aria-label={label} disabled={disabled} className="w-44">
      {MEMBER_ROLES.map((role) => (
        <option key={role} value={role}>
          {MEMBER_ROLE_LABELS[role]}
        </option>
      ))}
    </Select>
  );
}

/** Who else may open the project. Shown to its owner. */
export function People({ project }: { project: Project }) {
  const queryClient = useQueryClient();
  const path = `/projects/${project.id}/members`;
  const key = ["members", project.id];
  const canCheck = useMe().data?.settings.canEmail;
  const members = useQuery({ queryKey: key, queryFn: () => api<Member[]>(path) });
  const refresh = () => queryClient.invalidateQueries({ queryKey: key });
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<MemberRole>("edit");
  const [copied, setCopied] = useState(false);
  const [removing, setRemoving] = useState<Member | null>(null);
  const invite = useMutation({
    mutationFn: () => api<Member & { link: string; emailed: boolean }>(path, { method: "POST", body: { email: email.trim(), role } }),
    onSuccess: () => {
      setEmail("");
      setCopied(false);
      void refresh();
    },
  });
  const change = useMutation({ mutationFn: ({ id, to }: { id: string; to: MemberRole }) => api(`${path}/${id}`, { method: "PATCH", body: { role: to } }), onSettled: refresh });
  const remove = useMutation({
    mutationFn: (member: Member) => api(`${path}/${member.id}`, { method: "DELETE" }),
    onSuccess: (_, member) => {
      setRemoving(null);
      if (invite.data?.id === member.id) invite.reset();
      void refresh();
    },
  });
  return (
    <div id="people" className="scroll-mt-6">
      <Card>
        <CardHeader title="People" description="Let a colleague work in this project, or a client look at it. They see this project only." />
        <div className="space-y-4 p-4">
          <form
            className="flex flex-wrap items-end gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              invite.mutate();
            }}
          >
            <div className="min-w-52 flex-1">
              <Field label="Email">
                <Input type="email" value={email} onChange={(event) => setEmail(event.target.value)} required maxLength={254} placeholder="sam@example.com" autoComplete="off" />
              </Field>
            </div>
            <RoleSelect value={role} onChange={setRole} label="What they may do" />
            <Button type="submit" loading={invite.isPending}>
              <UserPlus className="size-4" aria-hidden /> Invite
            </Button>
          </form>
          <p className="text-[13px] text-muted">
            {role === "edit"
              ? "They can run searches, paid from your HybridAPI account up to your limits, and change or remove what is saved. They cannot invite others, connect tools, share reports, or change limits."
              : "They see everything in the project, including notes, message drafts and what runs cost, and can change nothing. To show a client results only, share a report instead."}
          </p>
          <ErrorNote error={invite.error ?? members.error ?? change.error} />
          {invite.data && (
            <div role="status" className="space-y-2 rounded-md border border-line bg-sunken p-3 text-[13px]">
              <p>
                {invite.data.emailed ? `We emailed ${invite.data.email} a link. You can also send it yourself.` : `Send this link to ${invite.data.email}.`} {canCheck ? "It works for that address only, for 14 days." : "It works once, for 14 days. This install cannot check email addresses, so whoever has the link can use it."}
              </p>
              <Button
                size="sm"
                onClick={() => {
                  void navigator.clipboard.writeText(invite.data.link).then(() => setCopied(true));
                }}
              >
                <Copy className="size-3.5" aria-hidden /> {copied ? "Copied" : "Copy the link"}
              </Button>
            </div>
          )}
          {members.data && members.data.length > 0 && (
            <ul className="divide-y divide-line border-t border-line">
              {members.data.map((member) => (
                <li key={member.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-2 text-sm font-medium break-all">
                      {member.name ?? member.email} {!member.joined && <Badge>invited</Badge>}
                    </p>
                    <p className="text-[13px] break-all text-muted">{member.joined ? member.email : `The invitation ${new Date(member.expiresAt ?? 0) < new Date() ? "ended" : "ends"} ${dateOnly(member.expiresAt)}`}</p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <RoleSelect value={member.role} onChange={(to) => change.mutate({ id: member.id, to })} label={`What ${member.email} may do`} disabled={change.isPending} />
                    <Button size="sm" variant="ghost" onClick={() => setRemoving(member)} aria-label={`Remove ${member.email}`}>
                      <Trash2 className="size-3.5" aria-hidden />
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </Card>
      <ConfirmDialog open={removing !== null} onClose={() => setRemoving(null)} onConfirm={() => removing && remove.mutate(removing)} title={`Remove ${removing?.email ?? ""}?`} confirmLabel="Remove" danger pending={remove.isPending} error={remove.error}>
        <p>{removing?.joined ? "They lose access at once. What they added stays, and monitors and review checks they scheduled keep running until you stop them." : "Their invitation stops working."}</p>
      </ConfirmDialog>
    </div>
  );
}

/** For someone the project was shared with. */
export function LeaveProject({ project }: { project: Project }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [asking, setAsking] = useState(false);
  const leave = useMutation({
    mutationFn: () => api(`/projects/${project.id}/membership`, { method: "DELETE" }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["projects"] });
      router.replace("/projects");
    },
  });
  return (
    <>
      <Button size="sm" variant="ghost" onClick={() => setAsking(true)}>
        <LogOut className="size-3.5" aria-hidden /> Leave project
      </Button>
      <ConfirmDialog open={asking} onClose={() => setAsking(false)} onConfirm={() => leave.mutate()} title={`Leave ${project.name}?`} confirmLabel="Leave" danger pending={leave.isPending} error={leave.error}>
        <p>You will need a new invitation to open it again.</p>
      </ConfirmDialog>
    </>
  );
}
