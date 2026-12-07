import { prisma } from "@/lib/db";
import type { Prisma } from "@/generated/prisma/client";

/** Service-wide record of Super Admin actions. Never throws: a logging failure must not block the action. */
export async function logPlatform(actor: { id: string; email: string }, action: string, a: { orgId?: string | null; targetId?: string | null; detail?: Record<string, unknown> } = {}) {
  try {
    await prisma.platformAuditLog.create({
      data: { actorId: actor.id, actorEmail: actor.email, action, orgId: a.orgId ?? null, targetId: a.targetId ?? null, detail: (a.detail ?? {}) as Prisma.InputJsonValue },
    });
  } catch (err) {
    console.error("[xeal] could not write the platform audit log", action, err);
  }
}
