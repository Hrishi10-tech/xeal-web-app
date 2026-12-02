/**
 * Standalone background worker (`npm run worker`). Use with WORKER_MODE=off on web instances
 * to run jobs (emails, sealing, reminders, expiry, webhooks) in a separate process.
 */
import "dotenv/config";
import { assertProductionSafe } from "@/lib/boot-guard";
import { startWorker } from "@/lib/jobs/worker";
import { getBoss } from "@/lib/jobs/boss";

try {
  assertProductionSafe(process.env);
} catch (err) {
  console.error(`[xeal] ${(err as Error).message}`);
  process.exit(1);
}

await startWorker();

async function shutdown() {
  console.log("[xeal] worker shutting down");
  const boss = await getBoss();
  await boss.stop({ graceful: true, timeout: 20000 });
  process.exit(0);
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
