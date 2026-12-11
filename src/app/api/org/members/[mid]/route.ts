import { z } from "zod";
import { route, json, parseJson, parseParams, idSchema, forbidden, notFound, conflict } from "@/lib/http";
import { requirePermission, assignableRoles } from "@/lib/rbac";
import { lastAdminRefusal } from "@/lib/roles";
import { logPlatform } from "@/lib/platform-audit";
import { prisma } from "@/lib/db";

type Ctx = { params: Promise<{ mid: string }> };

async function load(orgId: string, mid: string) {
  const m = await prisma.membership.findUnique({ where: { id: mid } });
  if (!m || m.orgId !== orgId) throw notFound("Member not found");
  // A Super Admin's membership is set in the database only.
  if (m.role === "SUPER_ADMIN") throw forbidden();
  return { ...m, role: m.role };
}

const otherAdmins = (orgId: string, excludingId: string) => prisma.membership.count({ where: { orgId, role: "ADMIN", id: { not: excludingId } } });

/** Admins and Super Admins change roles. An organization always keeps an Admin unless a Super Admin decides otherwise. */
export const PATCH = route<Ctx>(async (req, { params: p }) => {
  const { mid } = parseParams(await p, z.object({ mid: idSchema }));
  const ctx = await requirePermission("org:manage_members", req.headers);
  const { role } = await parseJson(req, z.object({ role: z.enum(["ADMIN", "MANAGER", "MEMBER"]) }));
  const m = await load(ctx.org.id, mid);
  if (!assignableRoles(ctx.role).includes(role)) throw forbidden();
  const refusal = lastAdminRefusal({ actor: ctx.role, targetRole: m.role, newRole: role, otherAdmins: await otherAdmins(ctx.org.id, m.id) });
  if (refusal) throw conflict(refusal);
  await prisma.membership.update({ where: { id: m.id }, data: { role } });
  if (ctx.superAdmin) await logPlatform(ctx.user, "member.role_changed", { orgId: ctx.org.id, targetId: m.userId, detail: { from: m.role, to: role } });
  return json({ ok: true });
});

export const DELETE = route<Ctx>(async (req, { params: p }) => {
  const { mid } = parseParams(await p, z.object({ mid: idSchema }));
  const ctx = await requirePermission("org:manage_members", req.headers);
  const m = await load(ctx.org.id, mid);
  const refusal = lastAdminRefusal({ actor: ctx.role, targetRole: m.role, newRole: null, otherAdmins: await otherAdmins(ctx.org.id, m.id) });
  if (refusal) throw conflict(refusal);
  await prisma.membership.delete({ where: { id: m.id } });
  if (ctx.superAdmin) await logPlatform(ctx.user, "member.removed", { orgId: ctx.org.id, targetId: m.userId, detail: { role: m.role } });
  return json({ ok: true });
});
