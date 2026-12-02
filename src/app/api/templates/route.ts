import { z } from "zod";
import { route, json, parseJson, idSchema } from "@/lib/http";
import { requirePermission, requireEnvelope } from "@/lib/rbac";
import { prisma } from "@/lib/db";
import { templateFromEnvelope, templateRoles } from "@/lib/templates";
import { appUrl } from "@/lib/env";

export const GET = route(async (req) => {
  const ctx = await requirePermission("template:manage", req.headers);
  const items = await prisma.template.findMany({ where: { orgId: ctx.org.id }, orderBy: { updatedAt: "desc" }, include: { createdBy: { select: { name: true } } } });
  return json({
    items: items.map((t) => ({
      id: t.id,
      name: t.name,
      title: t.title,
      roles: templateRoles(t),
      pageCount: t.pageCount,
      createdBy: t.createdBy.name,
      publicLink: t.publicLinkEnabled && t.publicLinkToken ? appUrl(`/p/${t.publicLinkToken}`) : null,
      updatedAt: t.updatedAt,
    })),
  });
});

/** Save a prepared draft as a template. */
export const POST = route(async (req) => {
  const ctx = await requirePermission("template:manage", req.headers);
  const body = await parseJson(req, z.object({ envelopeId: idSchema, name: z.string().trim().min(1).max(120) }));
  await requireEnvelope(ctx, body.envelopeId, "read");
  const t = await templateFromEnvelope(ctx, body.envelopeId, body.name);
  return json({ id: t.id }, { status: 201 });
});
