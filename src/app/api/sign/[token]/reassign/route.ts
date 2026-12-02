import { z } from "zod";
import { route, json, parseParams, parseJson, requestContext, enforceRateLimit, badRequest } from "@/lib/http";
import { loadSignerContext, requireVerified } from "@/lib/signer";
import { reassignRecipient, recipientActor } from "@/lib/envelopes/service";

type Ctx = { params: Promise<{ token: string }> };

/** Signer hands their turn to someone else (e.g. the right person in their company). */
export const POST = route<Ctx>(async (req, { params: p }) => {
  const { token } = parseParams(await p, z.object({ token: z.string().min(20).max(100) }));
  const c = await loadSignerContext(token);
  requireVerified(c);
  await enforceRateLimit(`reassign:${c.recipient.id}`, 3, 3600);
  if (c.envelope.part11) throw badRequest("Reassignment is disabled for Part 11 envelopes.");
  const body = await parseJson(
    req,
    z.object({ name: z.string().trim().min(1).max(100), email: z.string().trim().email().max(254), reason: z.string().trim().min(3).max(500) }),
  );
  if (body.email.toLowerCase() === c.recipient.email) throw badRequest("Enter someone else's email.");
  await reassignRecipient(c.envelope, c.recipient.id, body, recipientActor(c.recipient), requestContext(req), body.reason);
  return json({ ok: true });
});
