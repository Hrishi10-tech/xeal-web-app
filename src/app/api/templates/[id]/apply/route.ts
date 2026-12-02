import { z } from "zod";
import { route, json, parseParams, parseJson, idSchema } from "@/lib/http";
import { requirePermission, requireEnvelope } from "@/lib/rbac";
import { requireTemplate } from "@/lib/template-access";
import { applyTemplateEdit } from "@/lib/templates";

type Ctx = { params: Promise<{ id: string }> };

/** Saves the edited draft back into the template. */
export const POST = route<Ctx>(async (req, { params: p }) => {
  const { id } = parseParams(await p, z.object({ id: idSchema }));
  const ctx = await requirePermission("template:manage", req.headers);
  const t = await requireTemplate(ctx, id, "manage");
  const { envelopeId } = await parseJson(req, z.object({ envelopeId: idSchema }));
  await requireEnvelope(ctx, envelopeId, "manage");
  await applyTemplateEdit(t, envelopeId);
  return json({ ok: true });
});
