import { z } from "zod";
import { cookies } from "next/headers";
import { route, json, parseJson, enforceRateLimit } from "@/lib/http";
import { requireSuperAdmin, ORG_COOKIE } from "@/lib/rbac";
import { logPlatform } from "@/lib/platform-audit";
import { prisma } from "@/lib/db";
import { slugify } from "@/lib/utils-server";
import { randomToken } from "@/lib/crypto";

/** Create an organization (Super Admins only). It starts with no members: invite its Admin next. */
export const POST = route(async (req) => {
  const user = await requireSuperAdmin(req.headers);
  await enforceRateLimit(`create-org:${user.id}`, 30, 3600);
  const { name } = await parseJson(req, z.object({ name: z.string().trim().min(1).max(100) }));
  const org = await prisma.org.create({
    data: { name, slug: `${slugify(name) || "organization"}-${randomToken(4).toLowerCase().replace(/[^a-z0-9]/g, "")}` },
  });
  await logPlatform(user, "org.created", { orgId: org.id, detail: { name } });
  (await cookies()).set(ORG_COOKIE, org.id, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 60 * 60 * 24 * 365 });
  return json({ id: org.id }, { status: 201 });
});
