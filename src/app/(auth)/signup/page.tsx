import Link from "next/link";
import { redirect } from "next/navigation";
import { SignupForm } from "@/components/app/auth-forms";
import { getSession } from "@/lib/rbac";
import { isGoogleEnabled } from "@/lib/auth";
import { signupPageState } from "@/lib/signup";
import { Button } from "@/components/ui/button";

export const metadata = { title: "Create account" };

export default async function SignupPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  if (await getSession()) redirect("/dashboard");
  const { next } = await searchParams;
  const state = await signupPageState(next ?? null);
  if (!state.showForm) {
    return (
      <div data-testid="signup-closed">
        <h1 className="text-xl font-semibold">Invitation only</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Accounts on this Xeal server are created by invitation. Ask your administrator to invite you, then open the link in the email.
        </p>
        <Button asChild className="mt-6 w-full" size="lg">
          <Link href="/login">Sign in</Link>
        </Button>
      </div>
    );
  }
  return <SignupForm googleEnabled={isGoogleEnabled} invitedEmail={state.invitedEmail} note={state.note} />;
}
