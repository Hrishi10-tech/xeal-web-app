"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";

export function AcceptInvitationButton({ token, verified }: { token: string; verified: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  if (!verified) return <p className="mt-6 text-sm text-warning">Confirm your email first: check your inbox for the confirmation link, then reload this page.</p>;
  return (
    <Button
      size="lg"
      className="mt-6 w-full"
      disabled={busy}
      data-testid="accept-invitation"
      onClick={async () => {
        setBusy(true);
        const res = await fetch(`/api/invitations/${token}/accept`, { method: "POST" });
        const j = await res.json().catch(() => ({}));
        setBusy(false);
        if (!res.ok) return toast.error(j.error ?? "Could not accept");
        toast.success("Welcome aboard");
        router.push("/dashboard");
        router.refresh();
      }}
    >
      Accept invitation
    </Button>
  );
}
