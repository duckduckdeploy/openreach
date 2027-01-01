/** What someone invited to a project may do there. Its owner can do everything. */
export const MEMBER_ROLES = ["edit", "view"] as const;
export type MemberRole = (typeof MEMBER_ROLES)[number];
export type ProjectRole = "owner" | MemberRole;
export const MEMBER_ROLE_LABELS: Record<MemberRole, string> = { edit: "Can work in it", view: "Can look at it" };
