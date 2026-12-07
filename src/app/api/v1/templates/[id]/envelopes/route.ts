import { z } from "zod";
import { route, json, parseParams, parseJson, idSchema, requestContext, forbidden } from "@/lib/http";
import { requireApiKey } from "@/lib/api-auth";
import { can } from "@/lib/rbac";
import { requireTemplate } from "@/lib/template-access";
import { envelopeFromTemplate } from "@/lib/templates";
import { sendOrSubmit } from "@/lib/envelopes/approval";
import { apiEnvelope } from "@/lib/api-v1";

type Ctx = { params: Promise<{ id: string }> };

/** POST /api/v1/templates/:id/envelopes  { recipients: [{ roleName, name, email }], title?, send? } */
export const POST = route<Ctx>(async (req, { params: p }) => {
  const { id } = parseParams(await p, z.object({ id: idSchema }));
  const ctx = await requireApiKey(req);
  if (!can(ctx.role, "envelope:create")) throw forbidden();
  const t = await requireTemplate(ctx, id, "use");
  const body = await parseJson(
    req,
    z.object({
      title: z.string().trim().max(200).optional(),
      send: z.boolean().default(true),
      recipients: z.array(z.object({ roleName: z.string().min(1).max(60), name: z.string().trim().min(1).max(100), email: z.string().trim().email() })).min(1).max(50),
    }),
  );
  const env = await envelopeFromTemplate(ctx, t, body.recipients, requestContext(req), { title: body.title, source: "api" });
  if (body.send) await sendOrSubmit(ctx, env.id, requestContext(req));
  return json(await apiEnvelope(env.id), { status: 201 });
});
