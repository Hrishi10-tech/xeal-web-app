import Link from "next/link";
import { pageOrg, pageGuard } from "@/lib/page-auth";
import { requireTemplate } from "@/lib/template-access";
import { templateRoles, templateFields } from "@/lib/templates";
import { storage } from "@/lib/storage";
import { EnvelopePreview } from "@/components/app/envelope-preview";
import { Icon } from "@/components/app/icons";
import type { PageMeta } from "@/components/pdf/pdf-pages";

export const dynamic = "force-dynamic";
export const metadata = { title: "Template preview" };

export default async function TemplatePreviewPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await pageOrg();
  const t = await pageGuard(() => requireTemplate(ctx, id, "use"));
  const roles = templateRoles(t);
  const fields = templateFields(t);
  const idx = new Map(roles.map((r, i) => [r.roleName, i + 1]));
  const url = await storage().signedUrl(t.documentKey, { ttlSeconds: 1800, contentType: "application/pdf" });
  return (
    <div className="space-y-6">
      <Link href="/templates" className="inline-flex min-h-11 items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <Icon name="arrowLeft" className="size-4" /> Templates
      </Link>
      <div>
        <h1 className="text-2xl font-semibold">{t.name}</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {t.pageCount} page{t.pageCount === 1 ? "" : "s"} · {fields.length} field{fields.length === 1 ? "" : "s"}
        </p>
      </div>
      <ol className="flex flex-wrap gap-2" aria-label="Roles">
        {roles.map((r, i) => (
          <li key={r.roleName} className="flex items-center gap-2 rounded-full border border-border px-3 py-1.5 text-sm">
            <span className="rounded bg-raised px-1.5 text-xs">{i + 1}</span>
            {r.roleName} <span className="text-xs text-muted-foreground">· {r.role.toLowerCase()}</span>
          </li>
        ))}
      </ol>
      <EnvelopePreview
        defaultOpen
        url={url}
        pages={t.pages as unknown as PageMeta[]}
        fields={fields.map((f, i) => ({ id: String(i), type: f.type, page: f.page, x: f.x, y: f.y, w: f.w, h: f.h, recipientIndex: idx.get(f.roleName) ?? 0, filled: false }))}
      />
    </div>
  );
}
