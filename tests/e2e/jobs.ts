import { PgBoss } from "pg-boss";

/**
 * Runs a scheduled job *now* through the real worker: sends one job on the cron queue and waits for the worker
 * process (not this test) to complete it. Exercises the queue wiring and handler, not just the function.
 */
export async function runJobNow(queue: string, timeoutMs = 60_000): Promise<void> {
  const boss = new PgBoss({
    connectionString: process.env.DATABASE_URL ?? "postgresql://postgres:postgres@localhost:5432/xeal",
    schema: "pgboss",
    supervise: false,
    schedule: false,
    migrate: false,
  });
  boss.on("error", () => undefined);
  await boss.start();
  try {
    const id = await boss.send(queue, {});
    if (!id) throw new Error(`could not enqueue ${queue}`);
    const end = Date.now() + timeoutMs;
    while (Date.now() < end) {
      const job = await boss.getJobById(queue, id);
      if (job?.state === "completed") return;
      if (job?.state === "failed") throw new Error(`${queue} failed: ${JSON.stringify(job.output)}`);
      await new Promise((r) => setTimeout(r, 300));
    }
    throw new Error(`${queue} did not complete within ${timeoutMs} ms (is the worker running?)`);
  } finally {
    await boss.stop({ graceful: false }).catch(() => undefined);
  }
}
