import { z } from "zod";
import { route, json, parseParams, parseJson, idSchema, badRequest } from "@/lib/http";
import { requirePermission } from "@/lib/rbac";
import { requireTemplate } from "@/lib/template-access";
import { templateRoles } from "@/lib/templates";
import { prisma } from "@/lib/db";
import { randomToken } from "@/lib/crypto";
import { appUrl } from "@/lib/env";

type Ctx = { params: Promise<{ id: string }> };

/**
 * Public signing link: one template, many signers. Allowed when the template has exactly one SIGNER role
 * (the visitor) and every other role is a CC.
 */
export const POST = route<Ctx>(async (req, { params: p }) => {
  const { id } = parseParams(await p, z.object({ id: idSchema }));
  // Anyone can start a document from a public link with no approval step, so Members may not turn one on.
  const ctx = await requirePermission("template:public_link", req.headers);
  const t = await requireTemplate(ctx, id, "manage");
  const { enabled, rotate } = await parseJson(req, z.object({ enabled: z.boolean(), rotate: z.boolean().optional() }));
  if (enabled) {
    const roles = templateRoles(t);
    const signers = roles.filter((r) => r.role !== "CC");
    if (signers.length !== 1 || signers[0].role !== "SIGNER") throw badRequest("Public links need exactly one signer role (other roles may be CC).");
  }
  const token = !t.publicLinkToken || rotate ? randomToken(18) : t.publicLinkToken;
  await prisma.template.update({ where: { id: t.id }, data: { publicLinkEnabled: enabled, publicLinkToken: token } });
  return json({ enabled, url: enabled ? appUrl(`/p/${token}`) : null });
});
