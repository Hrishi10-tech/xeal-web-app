import { z } from "zod";
import { route, json, parseParams, idSchema, notFound, enforceRateLimit } from "@/lib/http";
import { requirePermission } from "@/lib/rbac";
import { prisma } from "@/lib/db";
import { inviteMember } from "@/lib/invitations";

type Ctx = { params: Promise<{ iid: string }> };

/** Resend: a fresh link (the previous one stops working) and a new 7-day expiry. */
export const POST = route<Ctx>(async (req, { params: p }) => {
  const { iid } = parseParams(await p, z.object({ iid: idSchema }));
  const ctx = await requirePermission("org:manage_members", req.headers);
  await enforceRateLimit(`invite-resend:${iid}`, 5, 3600);
  const inv = await prisma.invitation.findFirst({ where: { id: iid, orgId: ctx.org.id, acceptedAt: null, revokedAt: null } });
  if (!inv) throw notFound("Invitation not found");
  await inviteMember(ctx.org.id, inv.email, inv.role, { id: ctx.user.id, name: ctx.user.name });
  return json({ ok: true });
});
