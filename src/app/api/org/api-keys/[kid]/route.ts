import { z } from "zod";
import { route, json, parseParams, idSchema, notFound } from "@/lib/http";
import { requirePermission } from "@/lib/rbac";
import { prisma } from "@/lib/db";

type Ctx = { params: Promise<{ kid: string }> };

export const DELETE = route<Ctx>(async (req, { params: p }) => {
  const { kid } = parseParams(await p, z.object({ kid: idSchema }));
  const ctx = await requirePermission("org:manage_api", req.headers);
  const res = await prisma.apiKey.updateMany({ where: { id: kid, orgId: ctx.org.id, revokedAt: null }, data: { revokedAt: new Date() } });
  if (res.count === 0) throw notFound();
  return json({ ok: true });
});
