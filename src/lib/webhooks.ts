import { createHmac } from "node:crypto";
import { prisma } from "@/lib/db";
import { enqueueWebhook } from "@/lib/jobs/boss";
import type { Prisma } from "@/generated/prisma/client";
import { resolvePublicTarget, postPinned, describeNetworkError } from "@/lib/ssrf";

export const WEBHOOK_EVENTS = [
  "envelope.sent",
  "envelope.viewed",
  "envelope.signed",
  "envelope.completed",
  "envelope.declined",
  "envelope.voided",
  "envelope.expired",
] as const;
export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number];

/** Records a delivery per subscribed webhook and queues it. Never throws into the caller. */
export async function emitWebhook(orgId: string, event: WebhookEvent, data: Record<string, unknown>) {
  try {
    const hooks = await prisma.webhook.findMany({ where: { orgId, active: true } });
    for (const h of hooks) {
      if (h.events.length > 0 && !h.events.includes(event)) continue;
      const delivery = await prisma.webhookDelivery.create({
        data: {
          webhookId: h.id,
          event,
          payload: { id: "", event, createdAt: new Date().toISOString(), data } as Prisma.InputJsonValue,
        },
      });
      await enqueueWebhook(delivery.id);
    }
  } catch (err) {
    console.error("[xeal] webhook emit failed", err);
  }
}

/** Signature header: `t=<unix>,v1=<hex hmac_sha256(secret, "<t>.<body>")>` (Stripe-style). */
export function signWebhook(secret: string, body: string, timestamp = Math.floor(Date.now() / 1000)) {
  const v1 = createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
  return `t=${timestamp},v1=${v1}`;
}

export async function deliverWebhook(deliveryId: string): Promise<void> {
  const d = await prisma.webhookDelivery.findUnique({ where: { id: deliveryId }, include: { webhook: true } });
  if (!d || d.deliveredAt || !d.webhook.active) return;
  const payload = { ...(d.payload as Record<string, unknown>), id: d.id };
  const body = JSON.stringify(payload);
  let status = 0;
  let error: string | null = null;
  try {
    // Resolve once, validate every address, then connect to that exact address (no DNS rebinding window).
    const target = await resolvePublicTarget(d.webhook.url);
    const res = await postPinned(target, body, {
      "Content-Type": "application/json",
      "User-Agent": "Xeal-Webhooks/1.0",
      "Xeal-Event": d.event,
      "Xeal-Delivery": d.id,
      "Xeal-Signature": signWebhook(d.webhook.secret, body),
    });
    status = res.status;
    if (status < 200 || status >= 300) error = `HTTP ${status}`;
  } catch (err) {
    // Only a category is stored; raw errors can leak internal hostnames or addresses.
    error = describeNetworkError(err);
  }
  await prisma.webhookDelivery.update({
    where: { id: d.id },
    data: { attempts: { increment: 1 }, lastStatus: status || null, lastError: error, deliveredAt: error ? null : new Date() },
  });
  // Throwing makes pg-boss retry with exponential backoff.
  if (error) throw new Error(`Webhook delivery ${d.id} failed: ${error}`);
}
