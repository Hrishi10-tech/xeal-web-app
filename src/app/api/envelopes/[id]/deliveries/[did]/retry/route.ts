import { z } from "zod";
import { route, json, parseParams, idSchema, notFound, conflict, enforceRateLimit } from "@/lib/http";
import { requireOrg, requireEnvelope } from "@/lib/rbac";
import { prisma } from "@/lib/db";
import { retryDelivery } from "@/lib/email/outbox";

type Ctx = { params: Promise<{ id: string; did: string }> };

/** Retry a failed email from the envelope page. */
export const POST = route<Ctx>(async (req, { params: p }) => {
  const { id, did } = parseParams(await p, z.object({ id: idSchema, did: idSchema }));
  const ctx = await requireOrg(req.headers);
  await requireEnvelope(ctx, id, "manage");
  await enforceRateLimit(`retry:${did}`, 10, 3600);
  const d = await prisma.emailDelivery.findFirst({ where: { id: did, envelopeId: id } });
  if (!d) throw notFound("Email not found");
  if (d.status === "SENT") throw conflict("This email was already delivered.");
  if (!(await retryDelivery(did))) {
    throw conflict(d.status === "QUEUED" ? "This email is being sent right now. Refresh in a moment." : "This email cannot be retried.");
  }
  return json({ ok: true });
});
