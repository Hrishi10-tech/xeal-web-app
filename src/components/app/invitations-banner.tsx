"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/app/icons";

export interface PendingInvitation {
  id: string;
  orgName: string;
  role: string;
  invitedBy: string | null;
}

/**
 * "You've been invited" on the dashboard, for every pending invitation addressed to the signed-in user.
 * Unconfirmed addresses are asked to confirm first, so the email-confirmation step stays for email sign-ups.
 */
export function InvitationsBanner({ invitations, verified }: { invitations: PendingInvitation[]; verified: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [gone, setGone] = useState<string[]>([]);
  const shown = invitations.filter((i) => !gone.includes(i.id));
  if (shown.length === 0) return null;

  const act = async (inv: PendingInvitation, action: "accept" | "decline") => {
    setBusy(inv.id);
    const res = await fetch(`/api/invitations/mine/${inv.id}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action }) });
    const j = await res.json().catch(() => ({}));
    setBusy(null);
    if (!res.ok) {
      toast.error(j.error ?? "Something went wrong");
      if (res.status === 410) setGone((g) => [...g, inv.id]);
      return;
    }
    setGone((g) => [...g, inv.id]);
    if (action === "accept") {
      toast.success(`You joined ${inv.orgName}`);
      router.refresh();
    } else {
      toast.success("Invitation declined");
    }
  };

  return (
    <div className="space-y-3" data-testid="invitations-banner">
      {shown.map((inv) => (
        <div key={inv.id} className="flex flex-col gap-3 rounded-card border border-primary/50 bg-surface p-4 text-sm sm:flex-row sm:items-center" role="status">
          <Icon name="users" className="hidden size-5 shrink-0 text-primary sm:block" />
          <div className="min-w-0 flex-1">
            <div className="font-medium">You&rsquo;ve been invited to {inv.orgName}</div>
            <div className="text-muted-foreground">
              {inv.invitedBy ? `${inv.invitedBy} invited you` : "You were invited"} as {inv.role.toLowerCase()}.
              {!verified && " Confirm your email address first, using the link we sent you, then come back here to join."}
            </div>
          </div>
          {verified && (
            <div className="flex gap-2">
              <Button size="sm" className="min-h-11" disabled={busy !== null} onClick={() => void act(inv, "accept")} data-testid={`join-invitation-${inv.id}`}>
                {busy === inv.id ? "Joining…" : "Join"}
              </Button>
              <Button size="sm" variant="ghost" className="min-h-11" disabled={busy !== null} onClick={() => void act(inv, "decline")} data-testid={`decline-invitation-${inv.id}`}>
                Decline
              </Button>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
