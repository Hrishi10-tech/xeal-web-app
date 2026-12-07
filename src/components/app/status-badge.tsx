import { cn } from "@/lib/utils";

const STYLES: Record<string, { label: string; cls: string }> = {
  DRAFT: { label: "Draft", cls: "border-border text-muted-foreground" },
  AWAITING_APPROVAL: { label: "Awaiting approval", cls: "border-warning/50 text-warning" },
  SENT: { label: "Sent", cls: "border-border text-foreground" },
  VIEWED: { label: "Viewed", cls: "border-border text-foreground" },
  PARTIALLY_SIGNED: { label: "Partially signed", cls: "border-primary/40 text-primary/90" },
  COMPLETED: { label: "Completed", cls: "border-primary bg-primary text-primary-foreground" },
  DECLINED: { label: "Declined", cls: "border-destructive/50 text-destructive" },
  VOIDED: { label: "Voided", cls: "border-border text-muted-foreground line-through decoration-1" },
  EXPIRED: { label: "Expired", cls: "border-warning/50 text-warning" },
  // recipient statuses
  CREATED: { label: "Waiting", cls: "border-border text-muted-foreground" },
};

export function statusLabel(status: string) {
  return STYLES[status]?.label ?? status.toLowerCase();
}

export function StatusBadge({ status, className, label }: { status: string; className?: string; label?: string }) {
  const s = STYLES[status] ?? { label: status, cls: "border-border text-muted-foreground" };
  return (
    <span
      data-status={status}
      className={cn("inline-flex h-6 items-center whitespace-nowrap rounded-full border px-2.5 text-xs font-medium", s.cls, className)}
    >
      {label ?? s.label}
    </span>
  );
}
