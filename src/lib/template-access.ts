import { prisma } from "@/lib/db";
import { notFound, forbidden } from "@/lib/http";
import { can, canAccessEnvelope, type OrgContext } from "@/lib/rbac";

/**
 * Templates are shared within the organization. Changing or deleting one: its creator, Admins and Super
 * Admins, and Managers for templates made by Members (the same rule as documents).
 */
export async function requireTemplate(ctx: OrgContext, id: string, mode: "use" | "manage") {
  const t = await prisma.template.findUnique({ where: { id } });
  if (!t || t.orgId !== ctx.org.id) throw notFound("Template not found");
  if (mode === "manage" && t.createdById !== ctx.user.id && !can(ctx.role, "envelope:manage_all")) {
    if (!(await canAccessEnvelope(ctx, { orgId: t.orgId, createdById: t.createdById }, "manage"))) throw forbidden();
  }
  return t;
}
