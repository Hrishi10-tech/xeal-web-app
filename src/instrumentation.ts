export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.NEXT_PHASE === "phase-production-build") return;
  // Refuse to serve with unsafe production configuration (default secrets, dev mail sink, http, dev switches).
  const { assertProductionSafe } = await import("@/lib/boot-guard");
  try {
    assertProductionSafe(process.env);
  } catch (err) {
    console.error(`[xeal] ${(err as Error).message}`);
    process.exit(1);
  }
  if ((process.env.WORKER_MODE ?? "inline") !== "inline") return;
  const { startWorker } = await import("@/lib/jobs/worker");
  // Do not block server start on the worker; it retries its own startup with backoff, forever.
  void startWorker();
}
