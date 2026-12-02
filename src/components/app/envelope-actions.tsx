"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Icon } from "@/components/app/icons";

async function post(url: string, body?: unknown) {
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j.error ?? "Request failed");
  return j;
}

export function DownloadButton({ envelopeId, kind, label }: { envelopeId: string; kind: "original" | "sealed"; label: string }) {
  const [busy, setBusy] = useState(false);
  return (
    <Button
      variant={kind === "sealed" ? "default" : "outline"}
      disabled={busy}
      data-testid={`download-${kind}`}
      onClick={async () => {
        setBusy(true);
        const res = await fetch(`/api/envelopes/${envelopeId}/document?kind=${kind}`);
        setBusy(false);
        const j = await res.json().catch(() => ({}));
        if (!res.ok) return toast.error(j.error ?? "Not available");
        window.open(j.url, "_blank", "noopener");
      }}
    >
      <Icon name="download" className="size-4" /> {label}
    </Button>
  );
}

export function VoidButton({ envelopeId }: { envelopeId: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <>
      <Button variant="destructive" onClick={() => setOpen(true)}>
        <Icon name="x" className="size-4" /> Void
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Void this envelope?</DialogTitle>
            <DialogDescription>Recipients can no longer open or sign it. This cannot be undone.</DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="void-reason">Reason</Label>
            <Textarea id="void-reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} />
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={busy || reason.trim().length < 3}
              onClick={async () => {
                setBusy(true);
                try {
                  await post(`/api/envelopes/${envelopeId}/void`, { reason });
                  toast.success("Envelope voided");
                  setOpen(false);
                  router.refresh();
                } catch (e) {
                  toast.error((e as Error).message);
                } finally {
                  setBusy(false);
                }
              }}
            >
              Void envelope
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function AttachmentLink({ envelopeId, attachmentId, name }: { envelopeId: string; attachmentId: string; name: string }) {
  return (
    <button
      className="inline-flex items-center gap-1 rounded-full border border-border px-2 py-0.5 text-xs text-muted-foreground hover:text-foreground"
      onClick={async () => {
        const res = await fetch(`/api/envelopes/${envelopeId}/attachments/${attachmentId}`);
        const j = await res.json().catch(() => ({}));
        if (!res.ok) return toast.error(j.error ?? "Not available");
        window.open(j.url, "_blank", "noopener");
      }}
    >
      <Icon name="file" className="size-3" /> {name}
    </button>
  );
}

export function InPersonButton({ envelopeId, recipient }: { envelopeId: string; recipient: { id: string; name: string } }) {
  const [open, setOpen] = useState(false);
  const [checked, setChecked] = useState(false);
  const [desc, setDesc] = useState("");
  return (
    <>
      <Button variant="ghost" size="sm" onClick={() => setOpen(true)}>
        <Icon name="phone" className="size-4" /> In person
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Sign in person with {recipient.name}</DialogTitle>
            <DialogDescription>Hand this device to the signer. You attest that you checked their identity; this is recorded in the audit trail.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <Input placeholder="ID checked, e.g. Passport ending 4821" value={desc} onChange={(e) => setDesc(e.target.value)} maxLength={120} />
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} className="size-4 accent-[#3DDC97]" />
              I verified this person&apos;s identity in person.
            </label>
          </div>
          <DialogFooter>
            <Button
              disabled={!checked || desc.trim().length < 2}
              onClick={async () => {
                try {
                  const j = await post(`/api/envelopes/${envelopeId}/recipients/${recipient.id}/in-person`, { idChecked: true, idDescription: desc });
                  window.location.assign(j.url);
                } catch (e) {
                  toast.error((e as Error).message);
                }
              }}
            >
              Start signing
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function RecipientActions({ envelopeId, recipient }: { envelopeId: string; recipient: { id: string; name: string; email: string } }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(recipient.name);
  const [email, setEmail] = useState(recipient.email);
  return (
    <div className="flex flex-wrap gap-1">
      <Button
        variant="ghost"
        size="sm"
        data-testid={`remind-${recipient.id}`}
        onClick={async () => {
          try {
            await post(`/api/envelopes/${envelopeId}/recipients/${recipient.id}/remind`);
            toast.success(`Reminder queued for ${recipient.email}`);
            router.refresh();
          } catch (e) {
            toast.error((e as Error).message);
          }
        }}
      >
        <Icon name="refresh" className="size-4" /> Send reminder now
      </Button>
      <Button variant="ghost" size="sm" onClick={() => setOpen(true)}>
        <Icon name="users" className="size-4" /> Reassign
      </Button>
      <InPersonButton envelopeId={envelopeId} recipient={recipient} />
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reassign recipient</DialogTitle>
            <DialogDescription>The new person receives a fresh link. The old link stops working.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1">
              <Label>Name</Label>
              <Input value={name} onChange={(e) => setName(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label>Email</Label>
              <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
            </div>
          </div>
          <DialogFooter>
            <Button
              onClick={async () => {
                try {
                  await post(`/api/envelopes/${envelopeId}/recipients/${recipient.id}/reassign`, { name, email });
                  toast.success("Recipient reassigned");
                  setOpen(false);
                  router.refresh();
                } catch (e) {
                  toast.error((e as Error).message);
                }
              }}
            >
              Reassign
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
