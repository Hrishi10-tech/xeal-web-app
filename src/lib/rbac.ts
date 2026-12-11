import { cookies, headers } from "next/headers";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { env } from "@/lib/env";
import { forbidden, notFound, unauthorized, HttpError } from "@/lib/http";
import type { Envelope } from "@/generated/prisma/client";
import { can, envelopeAccessRule, parseEmailList, STAFF_ROLES, type Permission, type Role } from "@/lib/roles";

export { can, assignableRoles, ROLE_LABEL, type Permission, type Role } from "@/lib/roles";

export const ORG_COOKIE = "xeal_org";

export interface OrgContext {
  user: { id: string; email: string; name: string; twoFactorEnabled: boolean; emailVerified: boolean };
  sessionId: string;
  org: { id: string; name: string; slug: string; part11Enabled: boolean; sessionTimeoutMinutes: number; brandSenderName: string | null; brandLogoKey: string | null; approvalRequired?: boolean };
  role: Role;
  /** SUPER_ADMIN membership or listed in SUPERADMIN_EMAILS (with a confirmed address): reaches every organization. */
  superAdmin?: boolean;
  /** Has a membership in this organization (a Super Admin may be looking in from outside). */
  member?: boolean;
}

export async function getSession(h?: Headers) {
  return auth.api.getSession({ headers: h ?? (await headers()) });
}

/**
 * A Super Admin has a SUPER_ADMIN membership (set in the database) or a listed address, and a confirmed
 * address either way, so nobody can claim the power by signing up unverified. `roles`: the user's membership roles.
 */
export function isSuperAdmin(user: { email: string; emailVerified?: boolean | null }, roles: readonly string[] = []) {
  if (!user.emailVerified) return false;
  return roles.includes("SUPER_ADMIN") || parseEmailList(env().SUPERADMIN_EMAILS).has(user.email.trim().toLowerCase());
}

/** isSuperAdmin when the user's memberships are not loaded yet. */
export async function isSuperAdminUser(user: { id: string; email: string; emailVerified?: boolean | null }) {
  if (!user.emailVerified) return false;
  if (isSuperAdmin(user)) return true;
  return (await prisma.membership.count({ where: { userId: user.id, role: "SUPER_ADMIN" } })) > 0;
}

/** No organization to show: `no_org` for people waiting for an invitation, `no_org_super` for Super Admins. */
export class NoOrgError extends HttpError {
  constructor(superAdmin: boolean) {
    super(403, superAdmin ? "Choose an organization to open." : "You are not in an organization yet. Ask an administrator to invite you.", superAdmin ? "no_org_super" : "no_org");
  }
}

type OrgRow = { id: string; name: string; slug: string; part11Enabled: boolean; sessionTimeoutMinutes: number; brandSenderName: string | null; brandLogoKey: string | null; approvalRequired: boolean };
const orgView = (o: OrgRow) => ({
  id: o.id,
  name: o.name,
  slug: o.slug,
  part11Enabled: o.part11Enabled,
  sessionTimeoutMinutes: o.sessionTimeoutMinutes,
  brandSenderName: o.brandSenderName,
  brandLogoKey: o.brandLogoKey,
  approvalRequired: o.approvalRequired,
});

/** Resolves the signed-in user and their active organization. Throws 401 when signed out. */
export async function requireOrg(h?: Headers): Promise<OrgContext> {
  const session = await getSession(h);
  if (!session) throw unauthorized();
  const memberships = await prisma.membership.findMany({
    where: { userId: session.user.id },
    include: { org: true },
    orderBy: { createdAt: "asc" },
  });
  let wanted: string | undefined;
  try {
    wanted = (await cookies()).get(ORG_COOKIE)?.value;
  } catch {
    wanted = undefined;
  }
  const user = {
    id: session.user.id,
    email: session.user.email,
    name: session.user.name,
    twoFactorEnabled: Boolean((session.user as { twoFactorEnabled?: boolean }).twoFactorEnabled),
    emailVerified: Boolean(session.user.emailVerified),
  };
  const base = { user, sessionId: session.session.id };
  if (isSuperAdmin(user, memberships.map((x) => x.role))) {
    const m = memberships.find((x) => x.orgId === wanted);
    const org = m?.org ?? (wanted ? await prisma.org.findUnique({ where: { id: wanted } }) : null) ?? memberships[0]?.org ?? null;
    if (!org) throw new NoOrgError(true);
    return { ...base, org: orgView(org), role: "SUPER_ADMIN", superAdmin: true, member: memberships.some((x) => x.orgId === org.id) };
  }
  if (memberships.length === 0) throw new NoOrgError(false);
  const m = memberships.find((x) => x.orgId === wanted) ?? memberships[0];
  // A SUPER_ADMIN membership with an unconfirmed address counts as Admin until the address is confirmed.
  return { ...base, org: orgView(m.org), role: m.role === "SUPER_ADMIN" ? "ADMIN" : m.role, superAdmin: false, member: true };
}

/** For the Super Admin console: the signed-in user, who must be a Super Admin. */
export async function requireSuperAdmin(h?: Headers) {
  const session = await getSession(h);
  if (!session) throw unauthorized();
  const user = { id: session.user.id, email: session.user.email, name: session.user.name, emailVerified: Boolean(session.user.emailVerified) };
  if (!(await isSuperAdminUser(user))) throw forbidden();
  return user;
}

/** Sending, self-signing, API keys and joining a workspace need a confirmed email address. */
export function requireVerifiedEmail(ctx: Pick<OrgContext, "user">) {
  if (!ctx.user.emailVerified) throw new HttpError(403, "Confirm your email address first. Check your inbox for the link, or resend it from the banner.", "email_unverified");
}

export async function requirePermission(perm: Permission, h?: Headers): Promise<OrgContext> {
  const ctx = await requireOrg(h);
  if (!can(ctx.role, perm)) throw forbidden();
  return ctx;
}

/** Is the creator an Admin or Manager here? Managers see Members' documents, not those of other staff. */
async function creatorIsStaff(orgId: string, userId: string) {
  const m = await prisma.membership.findUnique({ where: { orgId_userId: { orgId, userId } }, select: { role: true } });
  return Boolean(m && STAFF_ROLES.includes(m.role));
}

/** Envelope-level access: Admins and Super Admins see all, Managers their own and Members', Members their own. */
export async function canAccessEnvelope(ctx: Pick<OrgContext, "role" | "user" | "org">, env: Pick<Envelope, "orgId" | "createdById">, mode: "read" | "manage") {
  if (env.orgId !== ctx.org.id) return false;
  const isOwn = env.createdById === ctx.user.id;
  const needsCreatorRole = !isOwn && !can(ctx.role, mode === "read" ? "envelope:read_all" : "envelope:manage_all") && can(ctx.role, "envelope:read_members");
  const staff = needsCreatorRole ? await creatorIsStaff(env.orgId, env.createdById) : false;
  return envelopeAccessRule(ctx.role, { isOwn, creatorIsStaff: staff }, mode);
}

export async function requireEnvelope(ctx: OrgContext, envelopeId: string, mode: "read" | "manage") {
  const env = await prisma.envelope.findUnique({ where: { id: envelopeId } });
  // 404 (not 403) for other orgs' envelopes so IDs cannot be probed.
  if (!env || env.orgId !== ctx.org.id || env.discardedAt) throw notFound("Envelope not found");
  if (!(await canAccessEnvelope(ctx, env, mode))) throw forbidden();
  return env;
}

/** Visibility filter for envelope lists. Uses AND so callers can still add their own OR (search). */
export function envelopeScope(ctx: Pick<OrgContext, "role" | "user" | "org">) {
  // Discarded drafts are hidden from every list and count.
  // Template-editing drafts are not documents either.
  const hidden = { discardedAt: null, source: { not: "template_edit" } };
  if (can(ctx.role, "envelope:read_all")) return { orgId: ctx.org.id, ...hidden };
  if (can(ctx.role, "envelope:read_members")) {
    return {
      orgId: ctx.org.id,
      ...hidden,
      AND: [{ OR: [{ createdById: ctx.user.id }, { createdBy: { memberships: { none: { orgId: ctx.org.id, role: { in: [...STAFF_ROLES] } } } } }] }],
    };
  }
  return { orgId: ctx.org.id, createdById: ctx.user.id, ...hidden };
}
