import Link from "next/link";
import { Wordmark } from "@/components/brand/wordmark";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/app/icons";
import { resolveInvitation } from "@/lib/invitations";
import { getSession } from "@/lib/rbac";
import { AcceptInvitationButton } from "@/components/app/accept-invitation";

export const dynamic = "force-dynamic";
export const metadata = { title: "Invitation", robots: { index: false, follow: false } };

const MESSAGES = {
  revoked: "This invitation was withdrawn.",
  accepted: "This invitation was already accepted.",
  expired: "This invitation has expired. Ask for a new one.",
} as const;

export default async function InvitePage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ auto?: string }> }) {
  const { token } = await params;
  // auto=1: back from "Continue with Google" on this invitation, so join without the extra click.
  const auto = (await searchParams).auto === "1";
  const r = await resolveInvitation(token);
  const session = await getSession();
  const next = encodeURIComponent(`/invite/${token}`);
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center px-4 py-10">
      <Link href="/" aria-label="Xeal home" className="mb-8">
        <Wordmark height={40} />
      </Link>
      <div className="w-full max-w-sm rounded-card border border-border bg-surface p-6 text-center" data-testid="invite-card">
        {!r ? (
          <>
            <Icon name="alert" className="mx-auto size-8 text-warning" />
            <h1 className="mt-3 text-lg font-semibold">This invitation link is not valid</h1>
            <p className="mt-2 text-sm text-muted-foreground">Use the newest invitation email, or ask for a new one.</p>
          </>
        ) : r.state !== "pending" ? (
          <>
            <Icon name="alert" className="mx-auto size-8 text-warning" />
            <h1 className="mt-3 text-lg font-semibold">{MESSAGES[r.state]}</h1>
          </>
        ) : (
          <>
            <Icon name="users" className="mx-auto size-8 text-primary" />
            <h1 className="mt-3 text-lg font-semibold">Join {r.inv.org.name}</h1>
            <p className="mt-2 text-sm text-muted-foreground">
              Invitation for <span className="text-foreground">{r.inv.email}</span> as {r.inv.role.toLowerCase()}.
            </p>
            {session ? (
              session.user.email.toLowerCase() === r.inv.email ? (
                <AcceptInvitationButton token={token} verified={Boolean(session.user.emailVerified)} auto={auto} />
              ) : (
                <p className="mt-6 text-sm text-destructive">You are signed in as {session.user.email}. Sign out and sign in as {r.inv.email} to accept.</p>
              )
            ) : (
              <div className="mt-6 grid gap-2">
                <Button asChild size="lg">
                  <Link href={`/signup?next=${next}&email=${encodeURIComponent(r.inv.email)}`}>Create an account</Link>
                </Button>
                <Button asChild size="lg" variant="outline">
                  <Link href={`/login?next=${next}`}>I already have an account</Link>
                </Button>
              </div>
            )}
          </>
        )}
      </div>
    </main>
  );
}
