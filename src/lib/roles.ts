/**
 * Who may do what. Pure (no I/O) so the server, the browser and unit tests share one set of rules.
 *
 *   Super Admin  every organization (membership role SUPER_ADMIN set in the database, or server setting SUPERADMIN_EMAILS)
 *   Admin        their organizations: people, settings, API, every document; approves
 *   Manager      their organizations: Members' documents and their own; approves
 *   Member       their own documents; sending waits for approval when the organization requires it
 */

export type OrgRoleName = "ADMIN" | "MANAGER" | "MEMBER";
export type Role = OrgRoleName | "SUPER_ADMIN";

export const ORG_ROLES: readonly OrgRoleName[] = ["ADMIN", "MANAGER", "MEMBER"];
/** Roles whose documents a Manager does not see. */
export const STAFF_ROLES: readonly Role[] = ["SUPER_ADMIN", "ADMIN", "MANAGER"];

export const ROLE_LABEL: Record<Role, string> = {
  SUPER_ADMIN: "Super Admin",
  ADMIN: "Admin",
  MANAGER: "Manager",
  MEMBER: "Member",
};

export const ROLE_DESCRIPTION: Record<OrgRoleName, string> = {
  ADMIN: "People, settings, API keys and every document; approves Members' documents",
  MANAGER: "Sees every Member's document and approves them before they are sent",
  MEMBER: "Prepares documents; they are sent once approved",
};

export type Permission =
  | "envelope:create"
  | "envelope:read_own"
  | "envelope:manage_own"
  | "envelope:read_members"
  | "envelope:manage_members"
  | "envelope:read_all"
  | "envelope:manage_all"
  | "envelope:approve"
  | "template:manage"
  | "template:public_link"
  | "folder:manage"
  | "org:read"
  | "org:manage_members"
  | "org:manage_settings"
  | "org:manage_api"
  | "org:compliance_off"
  | "org:delete"
  | "platform:admin";

const MEMBER: Permission[] = ["envelope:create", "envelope:read_own", "envelope:manage_own", "template:manage", "org:read"];
const MANAGER: Permission[] = [...MEMBER, "envelope:read_members", "envelope:manage_members", "envelope:approve", "template:public_link", "folder:manage"];
const ADMIN: Permission[] = [...MANAGER, "envelope:read_all", "envelope:manage_all", "org:manage_members", "org:manage_settings", "org:manage_api"];
const SUPER_ADMIN: Permission[] = [...ADMIN, "org:compliance_off", "org:delete", "platform:admin"];

const ROLE_PERMISSIONS: Record<Role, ReadonlySet<Permission>> = {
  MEMBER: new Set(MEMBER),
  MANAGER: new Set(MANAGER),
  ADMIN: new Set(ADMIN),
  SUPER_ADMIN: new Set(SUPER_ADMIN),
};

export function can(role: Role, perm: Permission): boolean {
  return ROLE_PERMISSIONS[role]?.has(perm) ?? false;
}

/** Roles an actor may give inside an organization. Super Admin is never given from inside the app. */
export function assignableRoles(actor: Role): OrgRoleName[] {
  return actor === "SUPER_ADMIN" || actor === "ADMIN" ? ["ADMIN", "MANAGER", "MEMBER"] : [];
}

/**
 * Refuses a change that would leave an organization without an Admin. Only a Super Admin may do that,
 * because they can always appoint a new one.
 */
export function lastAdminRefusal(a: { actor: Role; targetRole: OrgRoleName; newRole: OrgRoleName | null; otherAdmins: number }): string | null {
  if (a.actor === "SUPER_ADMIN") return null;
  if (a.targetRole !== "ADMIN" || a.newRole === "ADMIN") return null;
  if (a.otherAdmins > 0) return null;
  return "An organization needs at least one Admin. Make someone else an Admin first.";
}

/**
 * Document access. `creatorIsStaff` = the creator is an Admin or Manager of the organization; a Manager
 * sees documents of Members (and of people who have left), not those of Admins or other Managers.
 */
export function envelopeAccessRule(role: Role, a: { isOwn: boolean; creatorIsStaff: boolean }, mode: "read" | "manage"): boolean {
  if (a.isOwn) return can(role, mode === "read" ? "envelope:read_own" : "envelope:manage_own");
  if (can(role, mode === "read" ? "envelope:read_all" : "envelope:manage_all")) return true;
  if (a.creatorIsStaff) return false;
  return can(role, mode === "read" ? "envelope:read_members" : "envelope:manage_members");
}

/**
 * Whether sending must wait for approval: only Members, only when the organization requires it, and not
 * when the Member is the only person on the document (signing it themselves reaches nobody else).
 */
export function needsApproval(a: { role: Role; approvalRequired: boolean; onlyRecipientIsSender: boolean }): boolean {
  return a.role === "MEMBER" && a.approvalRequired && !a.onlyRecipientIsSender;
}

/** SUPERADMIN_EMAILS: comma- or space-separated, case-insensitive. */
export function parseEmailList(list: string): Set<string> {
  return new Set(
    list
      .split(/[\s,;]+/)
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
  );
}
