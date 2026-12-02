import { z } from "zod";
import { route, json, parseParams, parseJson, idSchema, requestContext } from "@/lib/http";
import { requireOrg, requireEnvelope } from "@/lib/rbac";
import { reassignRecipient, userActor } from "@/lib/envelopes/service";

type Ctx = { params: Promise<{ id: string; rid: string }> };

/** Sender correction: replace who acts for a pending recipient. */
export const POST = route<Ctx>(async (req, { params: p }) => {
  const { id, rid } = parseParams(await p, z.object({ id: idSchema, rid: idSchema }));
  const ctx = await requireOrg(req.headers);
  const envelope = await requireEnvelope(ctx, id, "manage");
  const body = await parseJson(
    req,
    z.object({ name: z.string().trim().min(1).max(100), email: z.string().trim().email().max(254), reason: z.string().max(500).optional() }),
  );
  await reassignRecipient(envelope, rid, body, userActor(ctx), requestContext(req), body.reason);
  return json({ ok: true });
});
