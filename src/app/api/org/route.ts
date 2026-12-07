import { z } from "zod";
import { route, json, parseJson, forbidden, badRequest } from "@/lib/http";
import { normalizeOrigin } from "@/lib/csp";
import { requireOrg, requirePermission, can } from "@/lib/rbac";
import { prisma } from "@/lib/db";

export const GET = route(async (req) => {
  const ctx = await requireOrg(req.headers);
  const org = await prisma.org.findUniqueOrThrow({ where: { id: ctx.org.id } });
  return json({
    id: org.id,
    name: org.name,
    slug: org.slug,
    brandSenderName: org.brandSenderName,
    hasLogo: Boolean(org.brandLogoKey),
    part11Enabled: org.part11Enabled,
    sessionTimeoutMinutes: org.sessionTimeoutMinutes,
    embedAllowedOrigins: org.embedAllowedOrigins,
    approvalRequired: org.approvalRequired,
    role: ctx.role,
  });
});

const patch = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  brandSenderName: z.string().trim().max(100).nullable().optional(),
  part11Enabled: z.boolean().optional(),
  sessionTimeoutMinutes: z.number().int().min(5).max(240).optional(),
  embedAllowedOrigins: z.array(z.string().max(200)).max(20).optional(),
  approvalRequired: z.boolean().optional(),
});

export const PATCH = route(async (req) => {
  const ctx = await requirePermission("org:manage_settings", req.headers);
  const body = await parseJson(req, patch);
  // Turning compliance mode off weakens controls for everyone: Super Admins only.
  if (body.part11Enabled === false && ctx.org.part11Enabled && !can(ctx.role, "org:compliance_off")) throw forbidden("Only a Super Admin can turn off Part 11 mode.");
  let embedAllowedOrigins: string[] | undefined;
  if (body.embedAllowedOrigins) {
    embedAllowedOrigins = [];
    for (const o of body.embedAllowedOrigins.filter((x) => x.trim())) {
      const n = normalizeOrigin(o);
      if (!n) throw badRequest(`"${o}" is not a valid origin. Use e.g. https://app.example.com (no path).`);
      embedAllowedOrigins.push(n);
    }
    if (!can(ctx.role, "org:manage_api")) throw forbidden();
  }
  await prisma.org.update({
    where: { id: ctx.org.id },
    data: { ...body, embedAllowedOrigins: embedAllowedOrigins ? [...new Set(embedAllowedOrigins)] : undefined, brandSenderName: body.brandSenderName === "" ? null : body.brandSenderName },
  });
  return json({ ok: true });
});
