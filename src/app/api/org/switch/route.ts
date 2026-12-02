import { z } from "zod";
import { cookies } from "next/headers";
import { route, parseJson, json, forbidden, unauthorized } from "@/lib/http";
import { getSession, ORG_COOKIE } from "@/lib/rbac";
import { prisma } from "@/lib/db";

export const POST = route(async (req) => {
  const session = await getSession(req.headers);
  if (!session) throw unauthorized();
  const { orgId } = await parseJson(req, z.object({ orgId: z.string().min(1).max(64) }));
  const m = await prisma.membership.findUnique({ where: { orgId_userId: { orgId, userId: session.user.id } } });
  if (!m) throw forbidden();
  (await cookies()).set(ORG_COOKIE, orgId, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 60 * 60 * 24 * 365 });
  return json({ ok: true });
});
