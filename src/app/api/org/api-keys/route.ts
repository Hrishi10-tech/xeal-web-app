import { z } from "zod";
import { route, json, parseJson } from "@/lib/http";
import { requirePermission, requireVerifiedEmail } from "@/lib/rbac";
import { prisma } from "@/lib/db";
import { generateApiKey } from "@/lib/api-auth";

export const POST = route(async (req) => {
  const ctx = await requirePermission("org:manage_api", req.headers);
  requireVerifiedEmail(ctx);
  const { name } = await parseJson(req, z.object({ name: z.string().trim().min(1).max(60) }));
  const count = await prisma.apiKey.count({ where: { orgId: ctx.org.id, revokedAt: null } });
  if (count >= 25) return json({ error: "Revoke an old key first (limit 25)." }, { status: 400 });
  const k = generateApiKey();
  const row = await prisma.apiKey.create({ data: { orgId: ctx.org.id, name, prefix: k.prefix, keyHash: k.hash, createdById: ctx.user.id } });
  // The full key is returned exactly once.
  return json({ id: row.id, key: k.key, prefix: k.prefix }, { status: 201 });
});
