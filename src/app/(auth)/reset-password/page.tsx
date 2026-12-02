import { ResetPasswordForm } from "@/components/app/auth-forms";

export const metadata = { title: "New password" };

export default async function ResetPasswordPage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token } = await searchParams;
  if (!token) return <p className="text-sm text-muted-foreground">This reset link is invalid or has expired.</p>;
  return <ResetPasswordForm token={token} />;
}
