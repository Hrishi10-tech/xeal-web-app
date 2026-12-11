import { z } from "zod";
import { cookies } from "next/headers";
import { route, parseJson, json, forbidden, unauthorized, notFound } from "@/lib/http";
import { getSession, isSuperAdminUser, ORG_COOKIE } from "@/lib/rbac";
import { logPlatform } from "@/lib/platform-audit";
import { prisma } from "@/lib/db";

/** Choose the active organization: one you belong to, or (Super Admins) any, which is logged. */
export const POST = route(async (req) => {
  const session = await getSession(req.headers);
  if (!session) throw unauthorized();
  const { orgId } = await parseJson(req, z.object({ orgId: z.string().min(1).max(64) }));
  const m = await prisma.membership.findUnique({ where: { orgId_userId: { orgId, userId: session.user.id } } });
  if (!m) {
    if (!(await isSuperAdminUser(session.user))) throw forbidden();
    const org = await prisma.org.findUnique({ where: { id: orgId }, select: { id: true, name: true } });
    if (!org) throw notFound("Organization not found");
    await logPlatform(session.user, "org.opened", { orgId, detail: { name: org.name } });
  }
  (await cookies()).set(ORG_COOKIE, orgId, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 60 * 60 * 24 * 365 });
  return json({ ok: true });
});
