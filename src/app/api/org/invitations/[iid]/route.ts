import { z } from "zod";
import { route, json, parseParams, idSchema, notFound } from "@/lib/http";
import { requirePermission } from "@/lib/rbac";
import { prisma } from "@/lib/db";

type Ctx = { params: Promise<{ iid: string }> };

export const DELETE = route<Ctx>(async (req, { params: p }) => {
  const { iid } = parseParams(await p, z.object({ iid: idSchema }));
  const ctx = await requirePermission("org:manage_members", req.headers);
  const res = await prisma.invitation.updateMany({ where: { id: iid, orgId: ctx.org.id, acceptedAt: null, revokedAt: null }, data: { revokedAt: new Date(), tokenHash: null } });
  if (res.count === 0) throw notFound("Invitation not found");
  return json({ ok: true });
});
