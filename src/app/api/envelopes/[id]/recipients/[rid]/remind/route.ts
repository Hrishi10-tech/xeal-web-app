import { z } from "zod";
import { route, json, parseParams, idSchema, requestContext, enforceRateLimit } from "@/lib/http";
import { requireOrg, requireEnvelope } from "@/lib/rbac";
import { resendToRecipient } from "@/lib/envelopes/service";

type Ctx = { params: Promise<{ id: string; rid: string }> };

/** "Send reminder now": one reminder email to one pending recipient. */
export const POST = route<Ctx>(async (req, { params: p }) => {
  const { id, rid } = parseParams(await p, z.object({ id: idSchema, rid: idSchema }));
  const ctx = await requireOrg(req.headers);
  const envelope = await requireEnvelope(ctx, id, "manage");
  await enforceRateLimit(`remind:${rid}`, 5, 3600);
  const deliveryId = await resendToRecipient(ctx, envelope, rid, requestContext(req), true);
  return json({ ok: true, deliveryId });
});
