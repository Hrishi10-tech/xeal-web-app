import { z } from "zod";
import { route, json, parseParams, idSchema } from "@/lib/http";
import { requireApiKey } from "@/lib/api-auth";
import { apiEnvelope, apiRequireEnvelope } from "@/lib/api-v1";
import { sendOrSubmit } from "@/lib/envelopes/approval";
import { requestContext } from "@/lib/http";

type Ctx = { params: Promise<{ id: string }> };

export const GET = route<Ctx>(async (req, { params: p }) => {
  const { id } = parseParams(await p, z.object({ id: idSchema }));
  const ctx = await requireApiKey(req);
  await apiRequireEnvelope(ctx, id, "read");
  return json(await apiEnvelope(id));
});

/** POST /api/v1/envelopes/:id  {"action":"send"} sends a draft created earlier. */
export const POST = route<Ctx>(async (req, { params: p }) => {
  const { id } = parseParams(await p, z.object({ id: idSchema }));
  const ctx = await requireApiKey(req);
  await apiRequireEnvelope(ctx, id, "manage");
  const body = z.object({ action: z.literal("send") }).parse(await req.json().catch(() => ({})));
  if (body.action === "send") await sendOrSubmit(ctx, id, requestContext(req));
  return json(await apiEnvelope(id));
});
