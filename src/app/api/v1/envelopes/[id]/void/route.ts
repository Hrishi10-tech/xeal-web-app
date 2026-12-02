import { z } from "zod";
import { route, json, parseParams, parseJson, idSchema, requestContext } from "@/lib/http";
import { requireApiKey } from "@/lib/api-auth";
import { apiEnvelope, apiRequireEnvelope } from "@/lib/api-v1";
import { voidEnvelope } from "@/lib/envelopes/service";

type Ctx = { params: Promise<{ id: string }> };

export const POST = route<Ctx>(async (req, { params: p }) => {
  const { id } = parseParams(await p, z.object({ id: idSchema }));
  const ctx = await requireApiKey(req);
  const env = await apiRequireEnvelope(ctx, id, "manage");
  const { reason } = await parseJson(req, z.object({ reason: z.string().trim().min(3).max(500) }));
  await voidEnvelope(ctx, env, reason, requestContext(req));
  return json(await apiEnvelope(id));
});
