import { z } from "zod";
import { route, json, parseJson, forbidden, enforceRateLimit } from "@/lib/http";
import { requirePermission, assignableRoles, requireVerifiedEmail, ROLE_LABEL } from "@/lib/rbac";
import { prisma } from "@/lib/db";
import { inviteMember } from "@/lib/invitations";

export const GET = route(async (req) => {
  const ctx = await requirePermission("org:manage_members", req.headers);
  const items = await prisma.invitation.findMany({
    where: { orgId: ctx.org.id, acceptedAt: null, revokedAt: null },
    orderBy: { createdAt: "desc" },
    select: { id: true, email: true, role: true, expiresAt: true, createdAt: true },
  });
  return json({ items });
});

/** Invite by email. Same response whether or not the address already has an account. */
export const POST = route(async (req) => {
  const ctx = await requirePermission("org:manage_members", req.headers);
  requireVerifiedEmail(ctx);
  await enforceRateLimit(`invite:${ctx.org.id}`, 50, 3600);
  const body = await parseJson(req, z.object({ email: z.string().trim().toLowerCase().email().max(254), role: z.enum(["ADMIN", "MANAGER", "MEMBER"]) }));
  if (!assignableRoles(ctx.role).includes(body.role)) throw forbidden(`You cannot give the ${ROLE_LABEL[body.role]} role.`);
  const alreadyMember = await prisma.membership.findFirst({ where: { orgId: ctx.org.id, user: { email: body.email } }, select: { id: true } });
  // Do not reveal membership or account existence: existing members simply get no new invitation.
  if (!alreadyMember) await inviteMember(ctx.org.id, body.email, body.role, { id: ctx.user.id, name: ctx.user.name });
  return json({ ok: true, message: `If ${body.email} is not already a member, an invitation is on its way.` }, { status: 202 });
});
