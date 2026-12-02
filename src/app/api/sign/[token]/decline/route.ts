import { z } from "zod";
import { route, json, parseParams, parseJson, requestContext } from "@/lib/http";
import { loadSignerContext, requireVerified } from "@/lib/signer";
import { declineSigning } from "@/lib/envelopes/service";

type Ctx = { params: Promise<{ token: string }> };

export const POST = route<Ctx>(async (req, { params: p }) => {
  const { token } = parseParams(await p, z.object({ token: z.string().min(20).max(100) }));
  const c = await loadSignerContext(token);
  requireVerified(c);
  const { reason } = await parseJson(req, z.object({ reason: z.string().trim().min(3, "Tell the sender why").max(1000) }));
  await declineSigning(c.recipient, c.envelope, reason, requestContext(req));
  return json({ ok: true });
});
