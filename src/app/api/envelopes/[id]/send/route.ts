import { z } from "zod";
import { route, json, parseParams, idSchema, requestContext, enforceRateLimit } from "@/lib/http";
import { requireOrg, requireEnvelope } from "@/lib/rbac";
import { mintSigningToken } from "@/lib/envelopes/service";
import { sendOrSubmit } from "@/lib/envelopes/approval";
import { prisma } from "@/lib/db";

type Ctx = { params: Promise<{ id: string }> };

export const POST = route<Ctx>(async (req, { params: p }) => {
  const { id } = parseParams(await p, z.object({ id: idSchema }));
  const ctx = await requireOrg(req.headers);
  const envelope = await requireEnvelope(ctx, id, "manage");
  await enforceRateLimit(`send:${ctx.org.id}`, 300, 3600);
  // Members' documents may go to an approver first instead of the signers.
  const r = await sendOrSubmit(ctx, envelope.id, requestContext(req));
  if (r.submitted) return json({ ok: true, submitted: true, noApprovers: r.noApprovers });
  // "Sign it myself": hand the sender straight to their own signing session.
  if (envelope.selfSign) {
    const me = await prisma.recipient.findFirst({ where: { envelopeId: id, userId: ctx.user.id, status: { in: ["SENT", "VIEWED"] } } });
    if (me) {
      const { url } = await mintSigningToken(me.id, envelope.expiresAt);
      return json({ ok: true, signUrl: url });
    }
  }
  return json({ ok: true });
});
