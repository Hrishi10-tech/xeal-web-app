"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/app/icons";
import { LocalTime } from "@/components/app/local-time";
import { cn } from "@/lib/utils";

export interface DeliveryView {
  id: string;
  recipientId: string | null;
  toEmail: string;
  toName: string | null;
  type: string;
  status: "QUEUED" | "SENT" | "FAILED" | "CANCELLED";
  attempts: number;
  lastError: string | null;
  queuedAt: string;
  sentAt: string | null;
  failedAt: string | null;
}

export const EMAIL_TYPE_LABEL: Record<string, string> = {
  sign_request: "Signing request",
  reminder: "Reminder",
  cc_notice: "Copy notice",
  otp: "Verification code",
  completed: "Completed document",
  declined: "Decline notice",
  voided: "Void notice",
  expired: "Expiry notice",
  sender_update: "Update to sender",
  invite: "Invitation",
  test: "Test email",
};

function RetryButton({ envelopeId, deliveryId, size = "sm" }: { envelopeId: string; deliveryId: string; size?: "sm" | "default" }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <Button
      size={size}
      variant="outline"
      disabled={busy}
      data-testid={`retry-${deliveryId}`}
      onClick={async () => {
        setBusy(true);
        const res = await fetch(`/api/envelopes/${envelopeId}/deliveries/${deliveryId}/retry`, { method: "POST" });
        const j = await res.json().catch(() => ({}));
        setBusy(false);
        if (!res.ok) return toast.error(j.error ?? "Could not retry");
        toast.success("Retrying");
        router.refresh();
      }}
    >
      <Icon name="refresh" className="size-4" /> Retry
    </Button>
  );
}

/** Per-recipient email chip: Queued, Emailed (time), or Failed with reason and Retry. */
export function EmailChip({ envelopeId, delivery, canManage }: { envelopeId: string; delivery: DeliveryView | null; canManage: boolean }) {
  if (!delivery || delivery.status === "CANCELLED") return null;
  if (delivery.status === "SENT") {
    return (
      <span className="inline-flex min-h-6 items-center gap-1 rounded-full border border-border px-2.5 text-xs text-muted-foreground" data-testid="email-chip" data-email-status="SENT">
        <Icon name="mail" className="size-3.5 text-primary" /> Emailed <LocalTime iso={delivery.sentAt} mode="relative" />
      </span>
    );
  }
  if (delivery.status === "QUEUED") {
    return (
      <span className="inline-flex min-h-6 items-center gap-1 rounded-full border border-border px-2.5 text-xs text-muted-foreground" data-testid="email-chip" data-email-status="QUEUED">
        <Icon name="clock" className="size-3.5" /> {delivery.attempts > 0 ? `Retrying (attempt ${delivery.attempts + 1})` : "Queued"}
      </span>
    );
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-2" data-testid="email-chip" data-email-status="FAILED">
      <span className="inline-flex min-h-6 items-center gap-1 rounded-full border border-destructive/50 px-2.5 text-xs text-destructive" title={delivery.lastError ?? undefined}>
        <Icon name="alert" className="size-3.5" /> Email failed
      </span>
      {canManage && <RetryButton envelopeId={envelopeId} deliveryId={delivery.id} />}
    </span>
  );
}

export function EmailActivity({ envelopeId, items, canManage }: { envelopeId: string; items: DeliveryView[]; canManage: boolean }) {
  if (items.length === 0) return <p className="px-4 py-6 text-sm text-muted-foreground">No emails yet.</p>;
  return (
    <ul className="divide-y divide-border" data-testid="email-activity">
      {items.map((d) => (
        <li key={d.id} className="flex flex-col gap-2 px-4 py-3 text-sm sm:flex-row sm:items-center" data-delivery-status={d.status} data-delivery-type={d.type}>
          <div className="min-w-0 flex-1">
            <div className="font-medium">
              {EMAIL_TYPE_LABEL[d.type] ?? d.type} <span className="font-normal text-muted-foreground">to {d.toName ? `${d.toName} <${d.toEmail}>` : d.toEmail}</span>
            </div>
            <div className={cn("text-xs", d.status === "FAILED" ? "text-destructive" : "text-muted-foreground")}>
              {d.status === "SENT" && (
                <>
                  Accepted by the mail server <LocalTime iso={d.sentAt} />
                </>
              )}
              {d.status === "QUEUED" && (d.attempts > 0 ? `Retrying after ${d.attempts} failed attempt${d.attempts === 1 ? "" : "s"}: ${d.lastError ?? ""}` : "Queued")}
              {d.status === "FAILED" && `Failed after ${d.attempts} attempt${d.attempts === 1 ? "" : "s"}: ${d.lastError ?? "unknown error"}`}
              {d.status === "CANCELLED" && `Not sent: ${d.lastError ?? "no longer needed"}`}
            </div>
          </div>
          {canManage && d.status === "FAILED" && d.type !== "otp" && <RetryButton envelopeId={envelopeId} deliveryId={d.id} />}
        </li>
      ))}
    </ul>
  );
}
