import { route, json, enforceRateLimit } from "@/lib/http";
import { requirePermission } from "@/lib/rbac";
import { prisma } from "@/lib/db";
import { verifySmtp } from "@/lib/mail";
import { env } from "@/lib/env";
import { queueEmail, dispatch } from "@/lib/email/outbox";

/** Email panel: SMTP status and this workspace's delivery stats. */
export const GET = route(async (req) => {
  const ctx = await requirePermission("org:manage_settings", req.headers);
  const smtp = await verifySmtp(0);
  const day = new Date(Date.now() - 86400_000);
  const [sent, failed, queued, recentFailures] = await Promise.all([
    prisma.emailDelivery.count({ where: { orgId: ctx.org.id, status: "SENT", sentAt: { gte: day } } }),
    prisma.emailDelivery.count({ where: { orgId: ctx.org.id, status: "FAILED", failedAt: { gte: day } } }),
    prisma.emailDelivery.count({ where: { orgId: ctx.org.id, status: "QUEUED" } }),
    prisma.emailDelivery.findMany({ where: { orgId: ctx.org.id, status: "FAILED" }, orderBy: { failedAt: "desc" }, take: 5, select: { id: true, envelopeId: true, toEmail: true, type: true, lastError: true, failedAt: true } }),
  ]);
  const e = env();
  // The panel shows host:port; for the SES API that is the regional HTTPS endpoint.
  const server =
    e.MAIL_TRANSPORT === "ses"
      ? { host: `Amazon SES API, email.${e.SES_REGION || "default region"}.amazonaws.com`, port: 443, secure: true }
      : { host: e.SMTP_HOST, port: e.SMTP_PORT, secure: e.SMTP_SECURE };
  return json({
    smtp: { ok: smtp.ok, error: smtp.error ?? null, checkedAt: smtp.checkedAt, ...server, from: e.MAIL_FROM },
    last24h: { sent, failed },
    queued,
    recentFailures,
  });
});

/** Send a test email to the signed-in admin through the normal outbox. */
export const POST = route(async (req) => {
  const ctx = await requirePermission("org:manage_settings", req.headers);
  await enforceRateLimit(`test-email:${ctx.user.id}`, 5, 3600);
  const id = await queueEmail(prisma, { orgId: ctx.org.id, toEmail: ctx.user.email, toName: ctx.user.name, type: "test", payload: { requestedBy: ctx.user.name } });
  await dispatch([id]);
  return json({ ok: true, deliveryId: id, to: ctx.user.email }, { status: 202 });
});
