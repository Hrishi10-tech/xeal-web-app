import { prisma } from "@/lib/db";
import { verifySmtp } from "@/lib/mail";

export const dynamic = "force-dynamic";

const WORKER_STALE_MS = 90_000; // 3 missed heartbeats

/**
 * Liveness + readiness. 503 when the database is down or no worker has sent a heartbeat recently
 * (emails, sealing, reminders and expiry would silently stop). SMTP problems are reported, not fatal:
 * deliveries queue and retry.
 */
export async function GET() {
  const checks: Record<string, unknown> = {};
  let healthy = true;
  try {
    await prisma.$queryRaw`SELECT 1`;
    checks.db = { ok: true };
  } catch {
    checks.db = { ok: false };
    return Response.json({ ok: false, checks }, { status: 503 });
  }

  const beat = await prisma.workerHeartbeat.findFirst({ orderBy: { beatAt: "desc" } });
  const workerAgeMs = beat ? Date.now() - beat.beatAt.getTime() : null;
  const workerOk = workerAgeMs !== null && workerAgeMs < WORKER_STALE_MS;
  checks.worker = { ok: workerOk, lastHeartbeat: beat?.beatAt ?? null, ageSeconds: workerAgeMs === null ? null : Math.round(workerAgeMs / 1000) };
  if (!workerOk) healthy = false;

  const smtp = await verifySmtp(60_000);
  checks.smtp = { ok: smtp.ok, checkedAt: smtp.checkedAt, error: smtp.error };

  const hourAgo = new Date(Date.now() - 3600_000);
  const [queued, overdue, failedLastHour] = await Promise.all([
    prisma.emailDelivery.count({ where: { status: "QUEUED" } }),
    prisma.emailDelivery.count({ where: { status: "QUEUED", queuedAt: { lt: new Date(Date.now() - 10 * 60_000) } } }),
    prisma.emailDelivery.count({ where: { status: "FAILED", failedAt: { gte: hourAgo } } }),
  ]);
  checks.email = { queued, overdueOver10m: overdue, failedLastHour };

  return Response.json({ ok: healthy, checks }, { status: healthy ? 200 : 503, headers: { "Cache-Control": "no-store" } });
}
