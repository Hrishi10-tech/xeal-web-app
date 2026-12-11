import Link from "next/link";
import { redirect } from "next/navigation";
import { Wordmark } from "@/components/brand/wordmark";
import { getSession, requireOrg, isSuperAdminUser } from "@/lib/rbac";
import { pendingInvitationsFor } from "@/lib/invitations";
import { InvitationsBanner } from "@/components/app/invitations-banner";
import { VerifyEmailBanner } from "@/components/app/verify-email-banner";
import { SignOutButton } from "@/components/app/sign-out-button";

export const dynamic = "force-dynamic";
export const metadata = { title: "Waiting for an invitation" };

/** Signed in, but not in any organization yet: join one from an invitation, or ask for one. */
export default async function WelcomePage() {
  const session = await getSession();
  if (!session) redirect("/login");
  if (await isSuperAdminUser(session.user)) redirect("/admin");
  const inOrg = await requireOrg().then(
    () => true,
    () => false,
  );
  if (inOrg) redirect("/dashboard");
  const user = { id: session.user.id, email: session.user.email, emailVerified: Boolean(session.user.emailVerified) };
  const invitations = await pendingInvitationsFor(user);
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-xl flex-col justify-center gap-6 px-4 py-10">
      <Link href="/" aria-label="Xeal home">
        <Wordmark height={36} />
      </Link>
      {!user.emailVerified && <VerifyEmailBanner email={user.email} />}
      <div className="rounded-card border border-border bg-surface p-6" data-testid="welcome-no-org">
        <h1 className="text-xl font-semibold">You are not in an organization yet</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Signed in as {user.email}. Xeal accounts join organizations by invitation. Ask an Admin of your organization to invite this address,
          then open the link in the email or come back here.
        </p>
      </div>
      <InvitationsBanner invitations={invitations} verified={user.emailVerified} />
      <div>
        <SignOutButton />
      </div>
    </main>
  );
}
