"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export function BrandingForm({ senderName, hasLogo, canEdit }: { senderName: string; hasLogo: boolean; canEdit: boolean }) {
  const router = useRouter();
  const [name, setName] = useState(senderName);
  const [busy, setBusy] = useState(false);
  const patch = async (body: unknown) => {
    const res = await fetch("/api/org/branding", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? "Could not save");
  };
  return (
    <div className="space-y-5">
      <div className="space-y-2">
        <Label htmlFor="sender-name">Sender name</Label>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Input id="sender-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Defaults to the organization name" disabled={!canEdit} maxLength={100} />
          {canEdit && (
            <Button
              variant="outline"
              onClick={async () => {
                try {
                  await patch({ senderName: name });
                  toast.success("Sender name saved");
                  router.refresh();
                } catch (e) {
                  toast.error((e as Error).message);
                }
              }}
            >
              Save
            </Button>
          )}
        </div>
        <p className="text-xs text-muted-foreground">Emails show “{name || "Organization"} via Xeal”.</p>
      </div>
      <div className="space-y-2">
        <Label>Logo</Label>
        <p className="text-xs text-muted-foreground">
          PNG or JPG up to 1 MB. Use a light logo: it appears on the dark header of signer pages and emails. {hasLogo ? "A custom logo is active." : "Currently the Xeal wordmark."}
        </p>
        {canEdit && (
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input
              type="file"
              accept="image/png,image/jpeg"
              disabled={busy}
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                setBusy(true);
                const fd = new FormData();
                fd.set("file", f);
                const res = await fetch("/api/org/branding", { method: "POST", body: fd });
                setBusy(false);
                if (!res.ok) return toast.error((await res.json().catch(() => ({}))).error ?? "Upload failed");
                toast.success("Logo updated");
                router.refresh();
              }}
            />
            {hasLogo && (
              <Button
                variant="ghost"
                onClick={async () => {
                  await patch({ resetLogo: true });
                  toast.success("Back to the Xeal wordmark");
                  router.refresh();
                }}
              >
                Use Xeal default
              </Button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
