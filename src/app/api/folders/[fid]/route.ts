import { z } from "zod";
import { route, json, parseParams, parseJson, idSchema, notFound, conflict } from "@/lib/http";
import { requirePermission } from "@/lib/rbac";
import { prisma } from "@/lib/db";

type Ctx = { params: Promise<{ fid: string }> };

/** Deleting a folder un-files its envelopes (they are never deleted). Admins only. */
export const DELETE = route<Ctx>(async (req, { params: p }) => {
  const { fid } = parseParams(await p, z.object({ fid: idSchema }));
  const ctx = await requirePermission("org:manage_settings", req.headers);
  const res = await prisma.folder.deleteMany({ where: { id: fid, orgId: ctx.org.id } });
  if (res.count === 0) throw notFound();
  return json({ ok: true });
});

/** Rename a folder. */
export const PATCH = route<Ctx>(async (req, { params: p }) => {
  const { fid } = parseParams(await p, z.object({ fid: idSchema }));
  const ctx = await requirePermission("org:manage_settings", req.headers);
  const { name } = await parseJson(req, z.object({ name: z.string().trim().min(1).max(60) }));
  const clash = await prisma.folder.findFirst({ where: { orgId: ctx.org.id, name, NOT: { id: fid } } });
  if (clash) throw conflict("A folder with that name exists");
  const res = await prisma.folder.updateMany({ where: { id: fid, orgId: ctx.org.id }, data: { name } });
  if (res.count === 0) throw notFound();
  return json({ ok: true });
});
