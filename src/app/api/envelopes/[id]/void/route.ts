import { z } from "zod";
import { route, json, parseParams, parseJson, idSchema, requestContext } from "@/lib/http";
import { requireOrg, requireEnvelope } from "@/lib/rbac";
import { voidEnvelope } from "@/lib/envelopes/service";

type Ctx = { params: Promise<{ id: string }> };

export const POST = route<Ctx>(async (req, { params: p }) => {
  const { id } = parseParams(await p, z.object({ id: idSchema }));
  const ctx = await requireOrg(req.headers);
  const envelope = await requireEnvelope(ctx, id, "manage");
  const { reason } = await parseJson(req, z.object({ reason: z.string().trim().min(3, "Give a reason").max(500) }));
  await voidEnvelope(ctx, envelope, reason, requestContext(req));
  return json({ ok: true });
});
