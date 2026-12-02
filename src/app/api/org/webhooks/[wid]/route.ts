import { z } from "zod";
import { route, json, parseParams, idSchema, notFound } from "@/lib/http";
import { requirePermission } from "@/lib/rbac";
import { prisma } from "@/lib/db";

type Ctx = { params: Promise<{ wid: string }> };

export const GET = route<Ctx>(async (req, { params: p }) => {
  const { wid } = parseParams(await p, z.object({ wid: idSchema }));
  const ctx = await requirePermission("org:manage_api", req.headers);
  const w = await prisma.webhook.findFirst({ where: { id: wid, orgId: ctx.org.id } });
  if (!w) throw notFound();
  const deliveries = await prisma.webhookDelivery.findMany({ where: { webhookId: w.id }, orderBy: { createdAt: "desc" }, take: 25 });
  return json({ id: w.id, url: w.url, events: w.events, active: w.active, deliveries: deliveries.map(({ payload, ...d }) => ({ ...d, event: (payload as { event?: string }).event ?? d.event })) });
});

export const DELETE = route<Ctx>(async (req, { params: p }) => {
  const { wid } = parseParams(await p, z.object({ wid: idSchema }));
  const ctx = await requirePermission("org:manage_api", req.headers);
  const res = await prisma.webhook.deleteMany({ where: { id: wid, orgId: ctx.org.id } });
  if (res.count === 0) throw notFound();
  return json({ ok: true });
});
