import { SignerApp } from "@/components/signing/signer-app";

export const dynamic = "force-dynamic";
export const metadata = { title: "Sign", robots: { index: false, follow: false } };

/** Embedded signing view, framed by integrators (see /api/v1/.../embedded-url). */
export default async function EmbedSignPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <SignerApp token={token} embedded />;
}
