"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { authClient } from "@/lib/auth-client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/**
 * Where Google sends the user back. From an invitation link it returns to that invitation with auto=1: Google
 * addresses arrive confirmed, so the invitation page joins the workspace without an extra click.
 */
function googleCallback(next: string) {
  return /^\/invite\/[A-Za-z0-9_-]{20,100}$/.test(next) ? `${next}?auto=1` : next;
}

function GoogleButton({ label }: { label: string }) {
  const [busy, setBusy] = useState(false);
  const next = useNext();
  return (
    <Button
      type="button"
      variant="outline"
      className="w-full"
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        await authClient.signIn.social({ provider: "google", callbackURL: googleCallback(next) });
        setBusy(false);
      }}
    >
      <svg viewBox="0 0 24 24" className="size-4" aria-hidden fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
        <path d="M21 12.2c0-.7-.1-1.3-.2-1.9H12v3.6h5.1a4.4 4.4 0 0 1-1.9 2.9v2.4h3A9 9 0 0 0 21 12.2Z" />
        <path d="M12 21a8.9 8.9 0 0 0 6.2-2.3l-3-2.4a5.6 5.6 0 0 1-8.4-2.9H3.7v2.5A9 9 0 0 0 12 21Z" />
        <path d="M6.8 13.4a5.4 5.4 0 0 1 0-3.5V7.4H3.7a9 9 0 0 0 0 8.1l3.1-2.1Z" />
        <path d="M12 6.6c1.4 0 2.6.5 3.6 1.4l2.7-2.7A9 9 0 0 0 3.7 7.4l3.1 2.5A5.4 5.4 0 0 1 12 6.6Z" />
      </svg>
      {label}
    </Button>
  );
}

/** Only same-site relative paths are honoured as a post-login destination. */
function useNext(fallback = "/dashboard") {
  const sp = useSearchParams();
  const n = sp.get("next");
  return n && n.startsWith("/") && !n.startsWith("//") ? n : fallback;
}

function Divider() {
  return (
    <div className="my-5 flex items-center gap-3 text-xs text-muted-foreground">
      <span className="h-px flex-1 bg-border" />
      or
      <span className="h-px flex-1 bg-border" />
    </div>
  );
}

export function LoginForm({ googleEnabled, showSignupLink = true, error }: { googleEnabled: boolean; showSignupLink?: boolean; error?: string }) {
  const router = useRouter();
  const next = useNext();
  const [busy, setBusy] = useState(false);
  return (
    <>
      <h1 className="text-xl font-semibold">Sign in</h1>
      <p className="mt-1 text-sm text-muted-foreground">Welcome back to Xeal.</p>
      {error && (
        <p className="mt-4 rounded-lg border border-destructive/50 p-3 text-sm text-destructive" role="alert" data-testid="login-error">
          {error}
        </p>
      )}
      <form
        className="mt-6 space-y-4"
        onSubmit={async (e) => {
          e.preventDefault();
          const fd = new FormData(e.currentTarget);
          setBusy(true);
          const { data, error } = await authClient.signIn.email({
            email: String(fd.get("email")),
            password: String(fd.get("password")),
          });
          setBusy(false);
          if (error) {
            toast.error(error.message ?? "Could not sign in");
            return;
          }
          if ((data as { twoFactorRedirect?: boolean })?.twoFactorRedirect) {
            router.push(`/two-factor?next=${encodeURIComponent(next)}`);
            return;
          }
          router.push(next);
          router.refresh();
        }}
      >
        <div className="space-y-2">
          <Label htmlFor="email">Email</Label>
          <Input id="email" name="email" type="email" autoComplete="email" required />
        </div>
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <Label htmlFor="password">Password</Label>
            <Link href="/forgot-password" className="text-xs text-primary hover:underline">
              Forgot password?
            </Link>
          </div>
          <Input id="password" name="password" type="password" autoComplete="current-password" required />
        </div>
        <Button type="submit" className="w-full" size="lg" disabled={busy}>
          {busy ? "Signing in…" : "Sign in"}
        </Button>
      </form>
      {googleEnabled && (
        <>
          <Divider />
          <GoogleButton label="Continue with Google" />
        </>
      )}
      {showSignupLink && (
        <p className="mt-6 text-center text-sm text-muted-foreground">
          New to Xeal?{" "}
          <Link href="/signup" className="text-primary hover:underline">
            Create an account
          </Link>
        </p>
      )}
    </>
  );
}

export function SignupForm({ googleEnabled, invitedEmail, note }: { googleEnabled: boolean; invitedEmail?: string; note?: string }) {
  const router = useRouter();
  const next = useNext();
  const sp = useSearchParams();
  const presetEmail = invitedEmail ?? sp.get("email") ?? "";
  const [busy, setBusy] = useState(false);
  return (
    <>
      <h1 className="text-xl font-semibold">Create your account</h1>
      <p className="mt-1 text-sm text-muted-foreground">Send your first document in minutes.</p>
      {note && (
        <p className="mt-4 rounded-lg border border-border bg-raised p-3 text-sm" data-testid="signup-note">
          {note}
        </p>
      )}
      <form
        className="mt-6 space-y-4"
        onSubmit={async (e) => {
          e.preventDefault();
          const fd = new FormData(e.currentTarget);
          setBusy(true);
          const { error } = await authClient.signUp.email({
            name: String(fd.get("name")),
            email: String(fd.get("email")),
            password: String(fd.get("password")),
            callbackURL: next,
          });
          setBusy(false);
          if (error) {
            toast.error(error.message ?? "Could not create account");
            return;
          }
          router.push(next);
          router.refresh();
        }}
      >
        <div className="space-y-2">
          <Label htmlFor="name">Full name</Label>
          <Input id="name" name="name" autoComplete="name" required maxLength={100} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="email">Work email</Label>
          <Input id="email" name="email" type="email" autoComplete="email" required defaultValue={presetEmail} readOnly={Boolean(invitedEmail)} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="password">Password</Label>
          <Input id="password" name="password" type="password" autoComplete="new-password" minLength={10} required />
          <p className="text-xs text-muted-foreground">At least 10 characters.</p>
        </div>
        <Button type="submit" className="w-full" size="lg" disabled={busy}>
          {busy ? "Creating account…" : "Create account"}
        </Button>
      </form>
      {googleEnabled && (
        <>
          <Divider />
          <GoogleButton label="Sign up with Google" />
        </>
      )}
      <p className="mt-6 text-center text-sm text-muted-foreground">
        Already have an account?{" "}
        <Link href="/login" className="text-primary hover:underline">
          Sign in
        </Link>
      </p>
    </>
  );
}

export function TwoFactorForm() {
  const router = useRouter();
  const next = useNext();
  const [busy, setBusy] = useState(false);
  const [backup, setBackup] = useState(false);
  return (
    <>
      <h1 className="text-xl font-semibold">Two-factor authentication</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        {backup ? "Enter one of your backup codes." : "Enter the 6-digit code from your authenticator app."}
      </p>
      <form
        className="mt-6 space-y-4"
        onSubmit={async (e) => {
          e.preventDefault();
          const code = String(new FormData(e.currentTarget).get("code")).trim();
          setBusy(true);
          const { error } = backup
            ? await authClient.twoFactor.verifyBackupCode({ code })
            : await authClient.twoFactor.verifyTotp({ code, trustDevice: true });
          setBusy(false);
          if (error) {
            toast.error(error.message ?? "Invalid code");
            return;
          }
          router.push(next);
          router.refresh();
        }}
      >
        <Input name="code" inputMode={backup ? "text" : "numeric"} autoComplete="one-time-code" required className="text-center text-lg tracking-[0.4em]" />
        <Button type="submit" className="w-full" size="lg" disabled={busy}>
          Verify
        </Button>
      </form>
      <button type="button" className="mt-4 w-full text-center text-sm text-primary hover:underline" onClick={() => setBackup(!backup)}>
        {backup ? "Use authenticator code" : "Use a backup code"}
      </button>
    </>
  );
}

export function ForgotPasswordForm() {
  const [sent, setSent] = useState(false);
  return (
    <>
      <h1 className="text-xl font-semibold">Reset password</h1>
      {sent ? (
        <p className="mt-4 text-sm text-muted-foreground">If an account exists for that email, a reset link is on its way.</p>
      ) : (
        <form
          className="mt-6 space-y-4"
          onSubmit={async (e) => {
            e.preventDefault();
            const email = String(new FormData(e.currentTarget).get("email"));
            const { error } = await authClient.requestPasswordReset({ email, redirectTo: "/reset-password" });
            // Only claim a link is coming when the request went through.
            if (error) {
              toast.error(error.status === 429 ? "Too many reset requests. Wait a few minutes, then try again." : "We could not send the email right now. Try again in a moment.");
              return;
            }
            setSent(true);
          }}
        >
          <div className="space-y-2">
            <Label htmlFor="forgot-email">Email</Label>
            <Input id="forgot-email" name="email" type="email" autoComplete="email" required placeholder="you@company.com" />
          </div>
          <Button type="submit" className="w-full">
            Send reset link
          </Button>
        </form>
      )}
    </>
  );
}

export function ResetPasswordForm({ token }: { token: string }) {
  const router = useRouter();
  return (
    <>
      <h1 className="text-xl font-semibold">Choose a new password</h1>
      <form
        className="mt-6 space-y-4"
        onSubmit={async (e) => {
          e.preventDefault();
          const newPassword = String(new FormData(e.currentTarget).get("password"));
          const { error } = await authClient.resetPassword({ newPassword, token });
          if (error) {
            toast.error(error.message ?? "Could not reset password");
            return;
          }
          toast.success("Password updated");
          router.push("/login");
        }}
      >
        <div className="space-y-2">
          <Label htmlFor="reset-password">New password</Label>
          <Input id="reset-password" name="password" type="password" minLength={10} required autoComplete="new-password" />
          <p className="text-xs text-muted-foreground">At least 10 characters.</p>
        </div>
        <Button type="submit" className="w-full">
          Update password
        </Button>
      </form>
    </>
  );
}
