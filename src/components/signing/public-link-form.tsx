"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export function PublicLinkForm({ token }: { token: string }) {
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="mt-6 space-y-4"
      onSubmit={async (e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        setBusy(true);
        const res = await fetch(`/api/public/${token}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: fd.get("name"), email: fd.get("email") }),
        });
        const j = await res.json().catch(() => ({}));
        if (!res.ok) {
          setBusy(false);
          return toast.error(j.error ?? "Could not start");
        }
        window.location.assign(j.signUrl);
      }}
    >
      <div className="space-y-2">
        <Label htmlFor="pl-name">Full name</Label>
        <Input id="pl-name" name="name" autoComplete="name" required maxLength={100} />
      </div>
      <div className="space-y-2">
        <Label htmlFor="pl-email">Email</Label>
        <Input id="pl-email" name="email" type="email" autoComplete="email" required />
        <p className="text-xs text-muted-foreground">We will email you a code to confirm it is you, and a copy of the signed document.</p>
      </div>
      <Button type="submit" className="w-full" size="lg" disabled={busy}>
        {busy ? "Preparing…" : "Continue to sign"}
      </Button>
    </form>
  );
}
