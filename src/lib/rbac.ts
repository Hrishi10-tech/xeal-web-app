import { cookies, headers } from "next/headers";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { forbidden, notFound, unauthorized, HttpError } from "@/lib/http";
import type { OrgRole, Envelope } from "@/generated/prisma/client";

export const ORG_COOKIE = "xeal_org";

export type Permission =
  | "envelope:create"
  | "envelope:read_own"
  | "envelope:read_all"
  | "envelope:manage_own"
  | "envelope:manage_all"
  | "template:manage"
  | "org:read"
  | "org:manage_members"
  | "org:manage_settings"
  | "org:manage_api"
  | "org:delete"
  | "org:transfer_ownership";

const ROLE_PERMISSIONS: Record<OrgRole, Permission[]> = {
  MEMBER: ["envelope:create", "envelope:read_own", "envelope:manage_own", "template:manage", "org:read"],
  ADMIN: [
    "envelope:create",
    "envelope:read_own",
    "envelope:read_all",
    "envelope:manage_own",
    "envelope:manage_all",
    "template:manage",
    "org:read",
    "org:manage_members",
    "org:manage_settings",
    "org:manage_api",
  ],
  OWNER: [
    "envelope:create",
    "envelope:read_own",
    "envelope:read_all",
    "envelope:manage_own",
    "envelope:manage_all",
    "template:manage",
    "org:read",
    "org:manage_members",
    "org:manage_settings",
    "org:manage_api",
    "org:delete",
    "org:transfer_ownership",
  ],
};

export function can(role: OrgRole, perm: Permission): boolean {
  return ROLE_PERMISSIONS[role].includes(perm);
}

/** Roles a given actor is allowed to assign to others. Only owners may mint admins/owners. */
export function assignableRoles(actor: OrgRole): OrgRole[] {
  if (actor === "OWNER") return ["OWNER", "ADMIN", "MEMBER"];
  if (actor === "ADMIN") return ["MEMBER"];
  return [];
}

export interface OrgContext {
  user: { id: string; email: string; name: string; twoFactorEnabled: boolean; emailVerified: boolean };
  sessionId: string;
  org: { id: string; name: string; slug: string; part11Enabled: boolean; sessionTimeoutMinutes: number; brandSenderName: string | null; brandLogoKey: string | null };
  role: OrgRole;
}

export async function getSession(h?: Headers) {
  return auth.api.getSession({ headers: h ?? (await headers()) });
}

/** Resolves the signed-in user and their active org. Throws 401 when signed out. */
export async function requireOrg(h?: Headers): Promise<OrgContext> {
  const session = await getSession(h);
  if (!session) throw unauthorized();
  const memberships = await prisma.membership.findMany({
    where: { userId: session.user.id },
    include: { org: true },
    orderBy: { createdAt: "asc" },
  });
  if (memberships.length === 0) throw forbidden("You are not a member of any workspace");
  let wanted: string | undefined;
  try {
    wanted = (await cookies()).get(ORG_COOKIE)?.value;
  } catch {
    wanted = undefined;
  }
  const m = memberships.find((x) => x.orgId === wanted) ?? memberships[0];
  return {
    user: {
      id: session.user.id,
      email: session.user.email,
      name: session.user.name,
      twoFactorEnabled: Boolean((session.user as { twoFactorEnabled?: boolean }).twoFactorEnabled),
      emailVerified: Boolean(session.user.emailVerified),
    },
    sessionId: session.session.id,
    org: {
      id: m.org.id,
      name: m.org.name,
      slug: m.org.slug,
      part11Enabled: m.org.part11Enabled,
      sessionTimeoutMinutes: m.org.sessionTimeoutMinutes,
      brandSenderName: m.org.brandSenderName,
      brandLogoKey: m.org.brandLogoKey,
    },
    role: m.role,
  };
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

/** Envelope-level access: admins/owners see all org envelopes, members only their own. */
export function canAccessEnvelope(ctx: Pick<OrgContext, "role" | "user" | "org">, env: Pick<Envelope, "orgId" | "createdById">, mode: "read" | "manage") {
  if (env.orgId !== ctx.org.id) return false;
  if (env.createdById === ctx.user.id) return can(ctx.role, mode === "read" ? "envelope:read_own" : "envelope:manage_own");
  return can(ctx.role, mode === "read" ? "envelope:read_all" : "envelope:manage_all");
}

export async function requireEnvelope(ctx: OrgContext, envelopeId: string, mode: "read" | "manage") {
  const env = await prisma.envelope.findUnique({ where: { id: envelopeId } });
  // 404 (not 403) for other orgs' envelopes so IDs cannot be probed.
  if (!env || env.orgId !== ctx.org.id || env.discardedAt) throw notFound("Envelope not found");
  if (!canAccessEnvelope(ctx, env, mode)) throw forbidden();
  return env;
}

/** Visibility filter for envelope lists. */
export function envelopeScope(ctx: OrgContext) {
  // Discarded drafts are hidden from every list and count.
  // Template-editing drafts are not documents either.
  const hidden = { discardedAt: null, source: { not: "template_edit" } };
  return can(ctx.role, "envelope:read_all") ? { orgId: ctx.org.id, ...hidden } : { orgId: ctx.org.id, createdById: ctx.user.id, ...hidden };
}
