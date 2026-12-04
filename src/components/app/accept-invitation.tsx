"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";

/**
 * Accept button on /invite/[token]. With `auto` (back from "Continue with Google" on this invitation) a confirmed
 * user joins straight away; the button stays as a fallback if that request fails.
 */
export function AcceptInvitationButton({ token, verified, auto = false }: { token: string; verified: boolean; auto?: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const tried = useRef(false);

  const accept = useCallback(async () => {
    setBusy(true);
    const res = await fetch(`/api/invitations/${token}/accept`, { method: "POST" });
    const j = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) return toast.error(j.error ?? "Could not accept");
    toast.success("Welcome aboard");
    router.push("/dashboard");
    router.refresh();
  }, [token, router]);

  useEffect(() => {
    if (!auto || !verified || tried.current) return;
    tried.current = true;
    void accept();
  }, [auto, verified, accept]);

  if (!verified) return <p className="mt-6 text-sm text-warning">Confirm your email first: check your inbox for the confirmation link, then reload this page.</p>;
  return (
    <Button size="lg" className="mt-6 w-full" disabled={busy} data-testid="accept-invitation" onClick={() => void accept()}>
      {busy && auto ? "Joining…" : "Accept invitation"}
    </Button>
  );
}
