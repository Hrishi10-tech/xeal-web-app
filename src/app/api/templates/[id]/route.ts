import { z } from "zod";
import { route, json, parseParams, parseJson, idSchema } from "@/lib/http";
import { requirePermission } from "@/lib/rbac";
import { prisma } from "@/lib/db";
import { requireTemplate } from "@/lib/template-access";
import { templateRoles, templateFields, bulkCsvHeader } from "@/lib/templates";

type Ctx = { params: Promise<{ id: string }> };

export const GET = route<Ctx>(async (req, { params: p }) => {
  const { id } = parseParams(await p, z.object({ id: idSchema }));
  const ctx = await requirePermission("template:manage", req.headers);
  const t = await requireTemplate(ctx, id, "use");
  const roles = templateRoles(t);
  return json({ id: t.id, name: t.name, title: t.title, roles, fields: templateFields(t), csvHeader: bulkCsvHeader(roles) });
});

/** Rename. */
export const PATCH = route<Ctx>(async (req, { params: p }) => {
  const { id } = parseParams(await p, z.object({ id: idSchema }));
  const ctx = await requirePermission("template:manage", req.headers);
  const t = await requireTemplate(ctx, id, "manage");
  const { name } = await parseJson(req, z.object({ name: z.string().trim().min(1).max(120) }));
  await prisma.template.update({ where: { id: t.id }, data: { name } });
  return json({ ok: true });
});

export const DELETE = route<Ctx>(async (req, { params: p }) => {
  const { id } = parseParams(await p, z.object({ id: idSchema }));
  const ctx = await requirePermission("template:manage", req.headers);
  const t = await requireTemplate(ctx, id, "manage");
  await prisma.template.delete({ where: { id: t.id } });
  return json({ ok: true });
});
