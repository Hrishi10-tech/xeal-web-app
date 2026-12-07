import { pageOrg } from "@/lib/page-auth";
import { can } from "@/lib/roles";
import { prisma } from "@/lib/db";
import { templateRoles, bulkCsvHeader } from "@/lib/templates";
import { appUrl } from "@/lib/env";
import { TemplatesList } from "@/components/app/templates-list";

export const dynamic = "force-dynamic";
export const metadata = { title: "Templates" };

export default async function TemplatesPage() {
  const ctx = await pageOrg();
  const items = await prisma.template.findMany({ where: { orgId: ctx.org.id }, orderBy: { updatedAt: "desc" }, include: { createdBy: { select: { name: true } } } });
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Templates</h1>
        <p className="mt-1 text-sm text-muted-foreground">Reusable documents with roles. Send one, send in bulk from a CSV, or share a public signing link.</p>
      </div>
      <TemplatesList
        canPublicLink={can(ctx.role, "template:public_link")}
        items={items.map((t) => {
          const roles = templateRoles(t);
          return {
            id: t.id,
            name: t.name,
            title: t.title,
            roles,
            pageCount: t.pageCount,
            createdBy: t.createdBy.name,
            publicLink: t.publicLinkEnabled && t.publicLinkToken ? appUrl(`/p/${t.publicLinkToken}`) : null,
            csvHeader: bulkCsvHeader(roles),
          };
        })}
      />
    </div>
  );
}
