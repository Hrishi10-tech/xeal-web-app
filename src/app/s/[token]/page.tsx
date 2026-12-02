import { SignerApp } from "@/components/signing/signer-app";

export const dynamic = "force-dynamic";
export const metadata = { title: "Review and sign", robots: { index: false, follow: false } };

export default async function SignPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <SignerApp token={token} />;
}
