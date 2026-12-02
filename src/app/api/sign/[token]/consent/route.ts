import { z } from "zod";
import { route, json, parseParams, requestContext } from "@/lib/http";
import { loadSignerContext, requireVerified } from "@/lib/signer";
import { prisma } from "@/lib/db";
import { appendAudit } from "@/lib/audit";
import { recipientActor } from "@/lib/envelopes/service";
import { ESIGN_DISCLOSURE_VERSION } from "@/lib/consent";

type Ctx = { params: Promise<{ token: string }> };

export const POST = route<Ctx>(async (req, { params: p }) => {
  const { token } = parseParams(await p, z.object({ token: z.string().min(20).max(100) }));
  const c = await loadSignerContext(token);
  requireVerified(c);
  if (!c.recipient.consentedAt) {
    await prisma.recipient.update({ where: { id: c.recipient.id }, data: { consentedAt: new Date() } });
    await appendAudit(c.envelope.id, "recipient.consented", recipientActor(c.recipient), requestContext(req), { disclosureVersion: ESIGN_DISCLOSURE_VERSION });
  }
  return json({ ok: true });
});
