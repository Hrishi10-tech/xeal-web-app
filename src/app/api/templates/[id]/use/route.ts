import { z } from "zod";
import { route, json, parseParams, parseJson, idSchema, requestContext } from "@/lib/http";
import { requirePermission } from "@/lib/rbac";
import { requireTemplate } from "@/lib/template-access";
import { envelopeFromTemplate } from "@/lib/templates";
import { sendOrSubmit } from "@/lib/envelopes/approval";

type Ctx = { params: Promise<{ id: string }> };

const body = z.object({
  title: z.string().trim().max(200).optional(),
  send: z.boolean().default(false),
  recipients: z.array(z.object({ roleName: z.string().min(1).max(60), name: z.string().trim().min(1).max(100), email: z.string().trim().email().max(254) })).min(1).max(50),
});

/** Create an envelope from a template; optionally send it right away. */
export const POST = route<Ctx>(async (req, { params: p }) => {
  const { id } = parseParams(await p, z.object({ id: idSchema }));
  const ctx = await requirePermission("envelope:create", req.headers);
  const t = await requireTemplate(ctx, id, "use");
  const input = await parseJson(req, body);
  const env = await envelopeFromTemplate(ctx, t, input.recipients, requestContext(req), { title: input.title });
  const r = input.send ? await sendOrSubmit(ctx, env.id, requestContext(req)) : null;
  return json({ id: env.id, sent: Boolean(r && !r.submitted), submitted: Boolean(r?.submitted) }, { status: 201 });
});
