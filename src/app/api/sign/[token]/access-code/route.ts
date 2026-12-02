import { z } from "zod";
import { route, json, parseParams, parseJson, requestContext, enforceRateLimit, clientIp, HttpError } from "@/lib/http";
import { loadSignerContext, writeSignerSession } from "@/lib/signer";
import { verifySecret } from "@/lib/crypto";
import { appendAudit } from "@/lib/audit";
import { recipientActor } from "@/lib/envelopes/service";

type Ctx = { params: Promise<{ token: string }> };

export const POST = route<Ctx>(async (req, { params: p }) => {
  const { token } = parseParams(await p, z.object({ token: z.string().min(20).max(100) }));
  const c = await loadSignerContext(token);
  await enforceRateLimit(`ac:${c.recipient.id}`, 10, 900);
  await enforceRateLimit(`ac-ip:${clientIp(req)}`, 30, 900);
  const { code } = await parseJson(req, z.object({ code: z.string().trim().min(1).max(64) }));
  if (!c.recipient.accessCodeHash) return json({ ok: true });
  if (!verifySecret(code, c.recipient.accessCodeHash)) {
    await appendAudit(c.envelope.id, "recipient.access_code_failed", recipientActor(c.recipient), requestContext(req), {});
    throw new HttpError(400, "That access code is not correct.", "bad_access_code");
  }
  await writeSignerSession(c.recipient.id, { ...(c.session ?? {}), ac: 1 });
  await appendAudit(c.envelope.id, "recipient.access_code_passed", recipientActor(c.recipient), requestContext(req), {});
  return json({ ok: true });
});
