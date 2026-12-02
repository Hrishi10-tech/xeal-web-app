import { z } from "zod";
import { route, json, parseJson, conflict } from "@/lib/http";
import { requirePermission } from "@/lib/rbac";
import { prisma } from "@/lib/db";

export const GET = route(async (req) => {
  const ctx = await requirePermission("org:read", req.headers);
  return json({ items: await prisma.folder.findMany({ where: { orgId: ctx.org.id }, orderBy: { name: "asc" } }) });
});

export const POST = route(async (req) => {
  const ctx = await requirePermission("envelope:create", req.headers);
  const { name } = await parseJson(req, z.object({ name: z.string().trim().min(1).max(60) }));
  const exists = await prisma.folder.findUnique({ where: { orgId_name: { orgId: ctx.org.id, name } } });
  if (exists) throw conflict("A folder with that name exists");
  const f = await prisma.folder.create({ data: { orgId: ctx.org.id, name } });
  return json(f, { status: 201 });
});
