import { z } from "zod";
import { route, json, parseParams, idSchema, notFound } from "@/lib/http";
import { requirePermission } from "@/lib/rbac";
import { prisma } from "@/lib/db";

type Ctx = { params: Promise<{ did: string }> };

/** Status of one delivery in this workspace (used by "Send test email" to show the outcome). */
export const GET = route<Ctx>(async (req, { params: p }) => {
  const { did } = parseParams(await p, z.object({ did: idSchema }));
  const ctx = await requirePermission("org:manage_settings", req.headers);
  const d = await prisma.emailDelivery.findFirst({ where: { id: did, orgId: ctx.org.id }, select: { id: true, status: true, attempts: true, lastError: true, sentAt: true, messageId: true } });
  if (!d) throw notFound();
  return json(d);
});
