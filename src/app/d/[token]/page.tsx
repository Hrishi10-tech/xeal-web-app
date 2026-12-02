import { notFound } from "next/navigation";
import { resolveDownloadToken } from "@/lib/download";
import { brandingForOrg } from "@/lib/branding";
import { BrandLogo } from "@/components/brand/wordmark";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/app/icons";

export const dynamic = "force-dynamic";
export const metadata = { title: "Download signed document", robots: { index: false, follow: false } };

export default async function DownloadPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const r = await resolveDownloadToken(token);
  if (!r) notFound();
  const brand = await brandingForOrg(r.envelope.orgId);
  return (
    <main className="min-h-dvh">
      <header className="border-b border-border">
        <div className="mx-auto flex h-14 max-w-md items-center px-4">
          <BrandLogo logoUrl={brand.logoUrl} name={brand.senderName} height={24} />
        </div>
      </header>
      <div className="mx-auto max-w-md px-4 py-12">
        <div className="rounded-card border border-border bg-surface p-6 text-center">
          <Icon name="check" className="mx-auto size-10 text-primary" />
          <h1 className="mt-4 text-xl font-semibold">{r.envelope.title}</h1>
          <p className="mt-2 text-sm text-muted-foreground">Everyone has signed. This is the final, digitally sealed PDF with its Certificate of Completion.</p>
          <Button asChild size="lg" className="mt-6 w-full">
            <a href={`/api/download/${token}`} data-testid="download-signed">
              <Icon name="download" className="size-4" /> Download signed PDF
            </a>
          </Button>
          <p className="mt-4 text-xs text-muted-foreground">This link is personal to you. Anyone can check the file at the Xeal verify page.</p>
        </div>
      </div>
    </main>
  );
}
