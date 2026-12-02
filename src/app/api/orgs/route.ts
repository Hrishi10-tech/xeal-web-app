import { z } from "zod";
import { cookies } from "next/headers";
import { route, json, parseJson, unauthorized, enforceRateLimit } from "@/lib/http";
import { getSession, ORG_COOKIE } from "@/lib/rbac";
import { prisma } from "@/lib/db";
import { slugify } from "@/lib/utils-server";
import { randomToken } from "@/lib/crypto";

/** Create a new workspace; the creator becomes its owner and it becomes active. */
export const POST = route(async (req) => {
  const session = await getSession(req.headers);
  if (!session) throw unauthorized();
  await enforceRateLimit(`create-org:${session.user.id}`, 10, 3600);
  const { name } = await parseJson(req, z.object({ name: z.string().trim().min(1).max(100) }));
  const org = await prisma.org.create({
    data: { name, slug: `${slugify(name) || "workspace"}-${randomToken(4).toLowerCase().replace(/[^a-z0-9]/g, "")}`, memberships: { create: { userId: session.user.id, role: "OWNER" } } },
  });
  (await cookies()).set(ORG_COOKIE, org.id, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 60 * 60 * 24 * 365 });
  return json({ id: org.id }, { status: 201 });
});
