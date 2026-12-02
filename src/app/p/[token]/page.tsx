import { notFound } from "next/navigation";
import { prisma } from "@/lib/db";
import { brandingForOrg } from "@/lib/branding";
import { BrandLogo } from "@/components/brand/wordmark";
import { PublicLinkForm } from "@/components/signing/public-link-form";

export const dynamic = "force-dynamic";
export const metadata = { title: "Sign", robots: { index: false, follow: false } };

export default async function PublicLinkPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!/^[A-Za-z0-9_-]{10,64}$/.test(token)) notFound();
  const t = await prisma.template.findUnique({ where: { publicLinkToken: token }, include: { org: true } });
  if (!t || !t.publicLinkEnabled) notFound();
  const brand = await brandingForOrg(t.orgId);
  return (
    <main className="min-h-dvh">
      <header className="border-b border-border">
        <div className="mx-auto flex h-14 max-w-md items-center px-4">
          <BrandLogo logoUrl={brand.logoUrl} name={brand.senderName} height={24} />
        </div>
      </header>
      <div className="mx-auto max-w-md px-4 py-10">
        <div className="rounded-card border border-border bg-surface p-6">
          <p className="text-sm text-muted-foreground">{brand.senderName} invites you to sign</p>
          <h1 className="mt-1 text-xl font-semibold">{t.title}</h1>
          {t.message && <p className="mt-3 whitespace-pre-line border-l-2 border-primary pl-3 text-sm">{t.message}</p>}
          <PublicLinkForm token={token} />
        </div>
      </div>
    </main>
  );
}
