"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";

async function patchOrg(body: unknown) {
  const res = await fetch("/api/org", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j.error ?? "Could not save");
}

export function WorkspaceName({ name, canEdit }: { name: string; canEdit: boolean }) {
  const router = useRouter();
  const [v, setV] = useState(name);
  return (
    <form
      className="flex flex-col gap-2 sm:flex-row"
      onSubmit={async (e) => {
        e.preventDefault();
        try {
          await patchOrg({ name: v });
          toast.success("Saved");
          router.refresh();
        } catch (err) {
          toast.error((err as Error).message);
        }
      }}
    >
      <Input value={v} onChange={(e) => setV(e.target.value)} disabled={!canEdit} maxLength={100} aria-label="Organization name" />
      {canEdit && <Button type="submit">Save</Button>}
    </form>
  );
}

export function ComplianceForm({ enabled, timeout, canEdit }: { enabled: boolean; timeout: number; canEdit: boolean }) {
  const router = useRouter();
  const [on, setOn] = useState(enabled);
  const [mins, setMins] = useState(timeout);
  return (
    <div className="space-y-4">
      <label className="flex items-start justify-between gap-4">
        <span>
          <span className="block text-sm font-medium">21 CFR Part 11 mode</span>
          <span className="block text-xs text-muted-foreground">
            Signers re-authenticate at signing and state the meaning of their signature. Printed name, date and meaning are applied to the
            document. Reassignment is disabled. Sessions time out after inactivity.
          </span>
        </span>
        <Switch checked={on} disabled={!canEdit} onCheckedChange={setOn} aria-label="Part 11 mode" />
      </label>
      <div className="space-y-2">
        <Label htmlFor="timeout">Session timeout (minutes)</Label>
        <Input id="timeout" type="number" min={5} max={240} value={mins} disabled={!canEdit} onChange={(e) => setMins(Number(e.target.value))} className="max-w-[8rem]" />
      </div>
      {canEdit && (
        <Button
          onClick={async () => {
            try {
              await patchOrg({ part11Enabled: on, sessionTimeoutMinutes: mins });
              toast.success("Compliance settings saved");
              router.refresh();
            } catch (err) {
              toast.error((err as Error).message);
            }
          }}
        >
          Save
        </Button>
      )}
      <p className="text-xs text-muted-foreground">Applies to envelopes created after the change. Existing envelopes keep the mode they were created with.</p>
    </div>
  );
}
