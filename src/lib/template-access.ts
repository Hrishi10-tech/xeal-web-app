import { prisma } from "@/lib/db";
import { notFound, forbidden } from "@/lib/http";
import { can, type OrgContext } from "@/lib/rbac";

/** Templates are shared within the org; only their creator or an admin/owner may change or delete them. */
export async function requireTemplate(ctx: OrgContext, id: string, mode: "use" | "manage") {
  const t = await prisma.template.findUnique({ where: { id } });
  if (!t || t.orgId !== ctx.org.id) throw notFound("Template not found");
  if (mode === "manage" && t.createdById !== ctx.user.id && !can(ctx.role, "envelope:manage_all")) throw forbidden();
  return t;
}
