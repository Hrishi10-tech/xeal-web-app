import { PgBoss } from "pg-boss";

export const QUEUES = {
  email: "email.deliver",
  complete: "envelope.complete",
  reminders: "cron.reminders",
  expiry: "cron.expiry",
  outbox: "cron.outbox-sweep",
  cleanup: "cron.cleanup",
  webhook: "webhook.deliver",
} as const;

const g = globalThis as unknown as { __xealBoss?: Promise<PgBoss> };

/** Shared pg-boss instance (one per process). Creates queues idempotently on first use. */
export function getBoss(): Promise<PgBoss> {
  if (!g.__xealBoss) {
    g.__xealBoss = (async () => {
      const boss = new PgBoss({ connectionString: process.env.DATABASE_URL!, schema: "pgboss" });
      boss.on("error", (err) => console.error("[xeal] pg-boss error", err));
      await boss.start();
      for (const name of Object.values(QUEUES)) {
        await boss.createQueue(name).catch(() => undefined);
      }
      return boss;
    })().catch((err) => {
      g.__xealBoss = undefined;
      throw err;
    });
  }
  return g.__xealBoss;
}

/**
 * Queue one email delivery. The payload is the delivery id only; retries are scheduled by the outbox
 * (attempt number in the singleton key), and the sweeper re-enqueues anything that slips through.
 */
export async function enqueueDelivery(deliveryId: string, attempt = 0, startAfterSeconds?: number) {
  const boss = await getBoss();
  await boss.send(QUEUES.email, { deliveryId }, { singletonKey: `${deliveryId}:${attempt}`, startAfter: startAfterSeconds, retryLimit: 0 });
}

export async function enqueueCompletion(envelopeId: string) {
  const boss = await getBoss();
  await boss.send(QUEUES.complete, { envelopeId }, { retryLimit: 5, retryDelay: 20, retryBackoff: true, singletonKey: envelopeId });
}

export async function enqueueWebhook(deliveryId: string, startAfter?: number) {
  const boss = await getBoss();
  await boss.send(QUEUES.webhook, { deliveryId }, { retryLimit: 8, retryDelay: 30, retryBackoff: true, startAfter });
}
