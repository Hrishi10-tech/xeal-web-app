import { z } from "zod";
import { route, json, parseParams, idSchema, requestContext } from "@/lib/http";
import { requirePermission } from "@/lib/rbac";
import { requireTemplate } from "@/lib/template-access";
import { templateEditDraft } from "@/lib/templates";

type Ctx = { params: Promise<{ id: string }> };

/** Opens the template in the full editor (as a temporary draft). */
export const POST = route<Ctx>(async (req, { params: p }) => {
  const { id } = parseParams(await p, z.object({ id: idSchema }));
  const ctx = await requirePermission("template:manage", req.headers);
  const t = await requireTemplate(ctx, id, "manage");
  const env = await templateEditDraft(ctx, t, requestContext(req));
  return json({ envelopeId: env.id }, { status: 201 });
});
