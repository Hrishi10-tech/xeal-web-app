import { z } from "zod";
import { route, json, parseJson, parseParams, idSchema, forbidden, notFound, conflict } from "@/lib/http";
import { requirePermission, assignableRoles } from "@/lib/rbac";
import { prisma } from "@/lib/db";
import type { OrgRole } from "@/generated/prisma/client";

type Ctx = { params: Promise<{ mid: string }> };

async function load(orgId: string, mid: string) {
  const m = await prisma.membership.findUnique({ where: { id: mid } });
  if (!m || m.orgId !== orgId) throw notFound("Member not found");
  return m;
}

/** Admins may manage members only; owners may manage everyone. A workspace always keeps one owner. */
function canTouch(actor: OrgRole, target: OrgRole) {
  return actor === "OWNER" || (actor === "ADMIN" && target === "MEMBER");
}

async function ensureAnotherOwner(orgId: string, excludingId: string) {
  const owners = await prisma.membership.count({ where: { orgId, role: "OWNER", id: { not: excludingId } } });
  if (owners === 0) throw conflict("A workspace needs at least one owner.");
}

export const PATCH = route<Ctx>(async (req, { params: p }) => {
  const { mid } = parseParams(await p, z.object({ mid: idSchema }));
  const ctx = await requirePermission("org:manage_members", req.headers);
  const { role } = await parseJson(req, z.object({ role: z.enum(["OWNER", "ADMIN", "MEMBER"]) }));
  const m = await load(ctx.org.id, mid);
  if (!canTouch(ctx.role, m.role) || !assignableRoles(ctx.role).includes(role)) throw forbidden();
  if (m.role === "OWNER" && role !== "OWNER") await ensureAnotherOwner(ctx.org.id, m.id);
  await prisma.membership.update({ where: { id: m.id }, data: { role } });
  return json({ ok: true });
});

export const DELETE = route<Ctx>(async (req, { params: p }) => {
  const { mid } = parseParams(await p, z.object({ mid: idSchema }));
  const ctx = await requirePermission("org:manage_members", req.headers);
  const m = await load(ctx.org.id, mid);
  if (!canTouch(ctx.role, m.role)) throw forbidden();
  if (m.role === "OWNER") await ensureAnotherOwner(ctx.org.id, m.id);
  await prisma.membership.delete({ where: { id: m.id } });
  return json({ ok: true });
});
