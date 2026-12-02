import { prisma } from "@/lib/db";

/**
 * Hourly housekeeping: expired rate-limit windows, old revoked or expired signing tokens, stale worker
 * heartbeats. Never touches audit events, deliveries or documents.
 */
export async function runCleanup(now = new Date()) {
  const rl = await prisma.appRateLimit.deleteMany({ where: { windowStart: { lt: new Date(now.getTime() - 24 * 3600_000) } } });
  const tokens = await prisma.signingToken.deleteMany({
    where: {
      OR: [
        { revokedAt: { lt: new Date(now.getTime() - 30 * 86400_000) } },
        { expiresAt: { lt: new Date(now.getTime() - 30 * 86400_000) } },
      ],
    },
  });
  const beats = await prisma.workerHeartbeat.deleteMany({ where: { beatAt: { lt: new Date(now.getTime() - 7 * 86400_000) } } });
  const authRl = await prisma.rateLimit.deleteMany({ where: { lastRequest: { lt: BigInt(now.getTime() - 24 * 3600_000) } } });
  return { rateLimits: rl.count + authRl.count, tokens: tokens.count, heartbeats: beats.count };
}
