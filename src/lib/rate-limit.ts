import { prisma } from "@/lib/db";
import { env } from "@/lib/env";

export interface RateLimitResult {
  ok: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

/**
 * Fixed-window limiter backed by Postgres (single atomic upsert; safe across instances, no Redis).
 */
export async function rateLimit(key: string, limit: number, windowSeconds: number): Promise<RateLimitResult> {
  const effectiveLimit = env().E2E_RELAXED_RATE_LIMITS ? limit * 50 : limit;
  const rows = await prisma.$queryRaw<{ count: number; windowStart: Date }[]>`
    INSERT INTO "AppRateLimit" ("key", "count", "windowStart")
    VALUES (${key}, 1, now())
    ON CONFLICT ("key") DO UPDATE SET
      "count" = CASE WHEN "AppRateLimit"."windowStart" < now() - make_interval(secs => ${windowSeconds}::int)
                     THEN 1 ELSE "AppRateLimit"."count" + 1 END,
      "windowStart" = CASE WHEN "AppRateLimit"."windowStart" < now() - make_interval(secs => ${windowSeconds}::int)
                     THEN now() ELSE "AppRateLimit"."windowStart" END
    RETURNING "count", "windowStart"`;
  const row = rows[0];
  const elapsed = (Date.now() - new Date(row.windowStart).getTime()) / 1000;
  return {
    ok: row.count <= effectiveLimit,
    remaining: Math.max(0, effectiveLimit - row.count),
    retryAfterSeconds: Math.max(1, Math.ceil(windowSeconds - elapsed)),
  };
}
