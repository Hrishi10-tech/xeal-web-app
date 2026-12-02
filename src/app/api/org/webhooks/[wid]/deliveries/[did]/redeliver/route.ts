import { z } from "zod";
import { route, json, parseParams, idSchema, notFound, enforceRateLimit } from "@/lib/http";
import { requirePermission } from "@/lib/rbac";
import { prisma } from "@/lib/db";
import { enqueueWebhook } from "@/lib/jobs/boss";
import type { Prisma } from "@/generated/prisma/client";

type Ctx = { params: Promise<{ wid: string; did: string }> };

/** Redeliver: a new delivery with the same event payload (receivers dedupe on the payload's original id). */
export const POST = route<Ctx>(async (req, { params: p }) => {
  const { wid, did } = parseParams(await p, z.object({ wid: idSchema, did: idSchema }));
  const ctx = await requirePermission("org:manage_api", req.headers);
  await enforceRateLimit(`redeliver:${wid}`, 30, 3600);
  const d = await prisma.webhookDelivery.findFirst({ where: { id: did, webhookId: wid, webhook: { orgId: ctx.org.id } } });
  if (!d) throw notFound("Delivery not found");
  const copy = await prisma.webhookDelivery.create({
    data: { webhookId: wid, event: d.event, payload: { ...(d.payload as Record<string, unknown>), redeliveryOf: d.id } as Prisma.InputJsonValue },
  });
  await enqueueWebhook(copy.id);
  return json({ id: copy.id }, { status: 201 });
});
