import { z } from "zod";
import { route, json, parseParams, parseJson, requestContext, enforceRateLimit, HttpError } from "@/lib/http";
import { loadSignerContext, requireConsent } from "@/lib/signer";
import { prisma } from "@/lib/db";
import { canRecipientAct } from "@/lib/routing";
import { submitSigning } from "@/lib/envelopes/service";
import { authMethodFor } from "@/lib/envelopes/complete";

type Ctx = { params: Promise<{ token: string }> };

const body = z.object({
  values: z.array(z.object({ fieldId: z.string().min(1).max(64), value: z.string().max(700_000) })).max(500),
  timezone: z.string().max(64).nullish(),
  meaning: z.enum(["AUTHORED", "REVIEWED", "APPROVED"]).nullish(),
  attestation: z.literal(true).optional(),
});

export const POST = route<Ctx>(async (req, { params: p }) => {
  const { token } = parseParams(await p, z.object({ token: z.string().min(20).max(100) }));
  const c = await loadSignerContext(token);
  requireConsent(c);
  await enforceRateLimit(`submit:${c.recipient.id}`, 10, 600);
  const input = await parseJson(req, body);
  const all = await prisma.recipient.findMany({ where: { envelopeId: c.envelope.id } });
  if (!canRecipientAct(c.envelope.routing, all, c.recipient.id)) throw new HttpError(409, "It is not your turn to sign yet.", "not_your_turn");
  if (c.envelope.part11) {
    // 21 CFR 11.200: re-authenticate at the time of signing, and state the meaning of the signature.
    if (!c.session?.ra || Date.now() / 1000 - c.session.ra > 600) throw new HttpError(401, "Re-authenticate to sign.", "reauth_required");
    if (!input.meaning) throw new HttpError(400, "Choose the meaning of your signature.", "meaning_required");
  }
  const method =
    c.session?.m === "account" ? "Xeal account session" : c.session?.m === "api" ? "Identity asserted by API caller (embedded)" : c.session?.m === "in_person" ? "In person, ID checked by host" : c.session?.m === "sms" ? `SMS one-time code${c.recipient.accessCodeHash ? " + access code" : ""}` : authMethodFor({ ...c.recipient, userId: null });
  const result = await submitSigning(
    c.recipient,
    c.envelope,
    input.values,
    { timezone: input.timezone, meaning: input.meaning ?? null, authMethod: method },
    requestContext(req),
  );
  return json({ ok: true, ...result });
});
