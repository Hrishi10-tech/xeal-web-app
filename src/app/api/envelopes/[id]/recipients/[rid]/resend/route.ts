import { z } from "zod";
import { route, json, parseParams, idSchema, requestContext, enforceRateLimit } from "@/lib/http";
import { requireOrg, requireEnvelope } from "@/lib/rbac";
import { resendToRecipient } from "@/lib/envelopes/service";

type Ctx = { params: Promise<{ id: string; rid: string }> };

export const POST = route<Ctx>(async (req, { params: p }) => {
  const { id, rid } = parseParams(await p, z.object({ id: idSchema, rid: idSchema }));
  const ctx = await requireOrg(req.headers);
  const envelope = await requireEnvelope(ctx, id, "manage");
  await enforceRateLimit(`resend:${rid}`, 5, 3600);
  await resendToRecipient(ctx, envelope, rid, requestContext(req));
  return json({ ok: true });
});
