"use client";

import { useState } from "react";
import { toast } from "sonner";
import { authClient } from "@/lib/auth-client";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/app/icons";

export function VerifyEmailBanner({ email }: { email: string }) {
  const [busy, setBusy] = useState(false);
  return (
    <div className="border-b border-warning/40 bg-surface" role="status" data-testid="verify-email-banner">
      <div className="mx-auto flex max-w-6xl flex-col gap-2 px-4 py-3 text-sm sm:flex-row sm:items-center">
        <Icon name="mail" className="hidden size-5 text-warning sm:block" />
        <p className="flex-1">
          <span className="font-medium text-warning">Confirm your email.</span>{" "}
          <span className="text-muted-foreground">We sent a link to {email}. You can prepare documents now, but sending needs a confirmed address.</span>
        </p>
        <Button
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            const { error } = await authClient.sendVerificationEmail({ email, callbackURL: "/dashboard" });
            setBusy(false);
            if (error) toast.error(error.message ?? "Could not send the email");
            else toast.success("Confirmation email sent");
          }}
        >
          Resend link
        </Button>
      </div>
    </div>
  );
}
