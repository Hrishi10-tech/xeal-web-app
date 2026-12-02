import os from "node:os";
import { getBoss, QUEUES } from "@/lib/jobs/boss";
import { completeEnvelope } from "@/lib/envelopes/complete";
import { expireDueEnvelopes, sendDueReminders } from "@/lib/envelopes/service";
import { deliverWebhook } from "@/lib/webhooks";
import { processDelivery, sweepOutbox } from "@/lib/email/outbox";
import { runCleanup } from "@/lib/jobs/cleanup";
import { verifySmtp } from "@/lib/mail";
import { prisma } from "@/lib/db";

const g = globalThis as unknown as { __xealWorker?: Promise<void>; __xealWorkerTimer?: ReturnType<typeof setInterval> };
const WORKER_ID = `${os.hostname()}:${process.pid}`;
export const HEARTBEAT_SECONDS = 30;

async function beat(startedAt: Date) {
  await prisma.workerHeartbeat.upsert({
    where: { id: WORKER_ID },
    create: { id: WORKER_ID, startedAt, beatAt: new Date() },
    update: { beatAt: new Date() },
  });
}

async function start() {
  const boss = await getBoss();
  const smtp = await verifySmtp(0);
  const via = process.env.MAIL_TRANSPORT === "ses" ? "Amazon SES API" : "SMTP";
  if (smtp.ok) console.log(`[xeal] ${via} connection verified`);
  else console.error(`[xeal] ${via} verification failed: ${smtp.error}. Emails will be retried.`);

  // One job = one delivery = one email. A failure never re-sends anything else.
  await boss.work<{ deliveryId: string }>(QUEUES.email, { batchSize: 1, pollingIntervalSeconds: 1 }, async ([job]) => {
    await processDelivery(job.data.deliveryId);
  });
  await boss.work<{ envelopeId: string }>(QUEUES.complete, { batchSize: 1, pollingIntervalSeconds: 1 }, async ([job]) => {
    await completeEnvelope(job.data.envelopeId);
  });
  await boss.work<{ deliveryId: string }>(QUEUES.webhook, { batchSize: 1, pollingIntervalSeconds: 2 }, async ([job]) => {
    await deliverWebhook(job.data.deliveryId);
  });
  await boss.work(QUEUES.reminders, async () => {
    const n = await sendDueReminders();
    if (n) console.log(`[xeal] queued ${n} reminder(s)`);
  });
  await boss.work(QUEUES.expiry, async () => {
    const n = await expireDueEnvelopes();
    if (n) console.log(`[xeal] expired ${n} envelope(s)`);
  });
  await boss.work(QUEUES.outbox, async () => {
    const r = await sweepOutbox();
    if (r.requeued || r.completions) console.log(`[xeal] outbox sweep: requeued ${r.requeued} email(s), ${r.completions} completion(s)`);
  });
  await boss.work(QUEUES.cleanup, async () => {
    await runCleanup();
  });
  await boss.schedule(QUEUES.reminders, "*/15 * * * *");
  await boss.schedule(QUEUES.expiry, "*/5 * * * *");
  await boss.schedule(QUEUES.outbox, "*/2 * * * *");
  await boss.schedule(QUEUES.cleanup, "17 * * * *");

  const startedAt = new Date();
  await beat(startedAt);
  if (g.__xealWorkerTimer) clearInterval(g.__xealWorkerTimer);
  g.__xealWorkerTimer = setInterval(() => void beat(startedAt).catch((e) => console.error("[xeal] heartbeat failed", e)), HEARTBEAT_SECONDS * 1000);
  g.__xealWorkerTimer.unref?.();
  console.log(`[xeal] background worker started (${WORKER_ID})`);
}

/** Starts the worker; on failure retries with exponential backoff (capped at 60s), forever. */
export function startWorker(): Promise<void> {
  if (g.__xealWorker) return g.__xealWorker;
  g.__xealWorker = new Promise<void>((resolve) => {
    let attempt = 0;
    const tryStart = () => {
      start()
        .then(resolve)
        .catch((err) => {
          attempt++;
          const delay = Math.min(60_000, 1000 * 2 ** Math.min(attempt, 6));
          console.error(`[xeal] worker failed to start (attempt ${attempt}); retrying in ${delay / 1000}s`, err);
          setTimeout(tryStart, delay).unref?.();
        });
    };
    tryStart();
  });
  return g.__xealWorker;
}
