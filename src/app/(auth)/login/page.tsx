import { redirect } from "next/navigation";
import { LoginForm } from "@/components/app/auth-forms";
import { getSession } from "@/lib/rbac";
import { isGoogleEnabled } from "@/lib/auth";
import { signupPageState } from "@/lib/signup";

export const metadata = { title: "Sign in" };

/** Errors Better Auth appends when an OAuth callback fails. */
function oauthError(code: string | undefined): string | undefined {
  if (!code) return undefined;
  if (/unable_to_create_user|signup_restricted|forbidden/i.test(code)) {
    return "That account cannot be created here: sign-up on this server is restricted. Ask your administrator for an invitation.";
  }
  return "Sign-in with Google did not complete. Try again.";
}

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  if (await getSession()) redirect("/dashboard");
  const { error } = await searchParams;
  const signup = await signupPageState(null);
  return <LoginForm googleEnabled={isGoogleEnabled} showSignupLink={signup.showForm} error={oauthError(error)} />;
}
