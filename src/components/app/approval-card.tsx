"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Icon } from "@/components/app/icons";

async function post(url: string, body: unknown) {
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j.error ?? "Request failed");
  return j;
}

/**
 * Shown while a document waits for approval. Approvers check the document below and approve (it is sent at
 * once) or reject with a reason; the sender can withdraw it to edit.
 */
export function ApprovalCard(props: {
  envelopeId: string;
  submittedBy: string;
  submittedAt: string | null;
  canDecide: boolean;
  canWithdraw: boolean;
  batchSize: number;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const url = `/api/envelopes/${props.envelopeId}/approval`;

  async function act(action: string, body: Record<string, unknown>, done: (j: { approved?: number; failures?: unknown[] }) => string) {
    setBusy(action);
    try {
      const j = await post(url, { action, ...body });
      toast.success(done(j));
      setRejecting(false);
      router.refresh();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="rounded-card border border-warning/50 bg-surface p-4" data-testid="approval-card" aria-labelledby="approval-title">
      <div className="flex items-start gap-3">
        <Icon name="alert" className="mt-0.5 size-5 shrink-0 text-warning" />
        <div className="min-w-0 flex-1">
          <h2 id="approval-title" className="font-medium">
            Waiting for approval
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {props.submittedBy} submitted this document. Nobody has received it yet.{" "}
            {props.canDecide ? "Check the document, recipients and fields below, then approve it to send it, or send it back with a reason." : "A Manager or Admin of this organization will approve it or send it back."}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            {props.canDecide && (
              <>
                <Button disabled={Boolean(busy)} onClick={() => act("approve", {}, () => "Approved and sent")} data-testid="approve-envelope">
                  <Icon name="check" className="size-4" /> {busy === "approve" ? "Approving…" : "Approve and send"}
                </Button>
                {props.batchSize > 1 && (
                  <Button
                    variant="outline"
                    disabled={Boolean(busy)}
                    onClick={() => act("approve", { wholeBatch: true }, (j) => `Approved ${j.approved ?? 0} document(s)${j.failures?.length ? `, ${j.failures.length} could not be sent` : ""}`)}
                    data-testid="approve-batch"
                  >
                    Approve all {props.batchSize} in this bulk send
                  </Button>
                )}
                <Button variant="outline" disabled={Boolean(busy)} onClick={() => setRejecting(true)} data-testid="reject-envelope">
                  <Icon name="x" className="size-4" /> Send back
                </Button>
              </>
            )}
            {props.canWithdraw && (
              <Button variant="ghost" disabled={Boolean(busy)} onClick={() => act("withdraw", {}, () => "Withdrawn. It is a draft again.")} data-testid="withdraw-envelope">
                Withdraw to edit
              </Button>
            )}
          </div>
        </div>
      </div>
      <Dialog open={rejecting} onOpenChange={setRejecting}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Send this document back?</DialogTitle>
            <DialogDescription>It returns to {props.submittedBy} as a draft with your reason, so they can fix it and submit it again.</DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="reject-reason">What needs to change</Label>
            <Textarea id="reject-reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={1000} data-testid="reject-reason" />
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setRejecting(false)}>
              Cancel
            </Button>
            <Button disabled={Boolean(busy) || reason.trim().length < 3} onClick={() => act("reject", { reason }, () => "Sent back to the sender")} data-testid="confirm-reject">
              Send back
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
