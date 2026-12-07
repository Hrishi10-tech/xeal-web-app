import Link from "next/link";
import { z } from "zod";
import { pageOrg } from "@/lib/page-auth";
import { listEnvelopes, STATUS_FILTERS } from "@/lib/envelopes/views";
import { StatusBadge, statusLabel } from "@/components/app/status-badge";
import { LocalTime } from "@/components/app/local-time";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MoveToFolderMenu } from "@/components/app/move-to-folder";
import { Icon } from "@/components/app/icons";
import { cn } from "@/lib/utils";
import { prisma } from "@/lib/db";
import { envelopeScope } from "@/lib/rbac";
import { pendingInvitationsFor } from "@/lib/invitations";
import { InvitationsBanner } from "@/components/app/invitations-banner";
import { approvalQueueWhere } from "@/lib/envelopes/approval";
import { can } from "@/lib/roles";

export const dynamic = "force-dynamic";
export const metadata = { title: "Documents" };

const qSchema = z.object({
  q: z.string().max(100).optional(),
  status: z.enum([...STATUS_FILTERS, "ACTION", "ALL"]).optional().catch(undefined),
  page: z.coerce.number().int().min(1).max(10000).optional().catch(1),
  folder: z.string().max(64).optional(),
  tag: z.string().max(40).optional(),
});

export default async function DashboardPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const ctx = await pageOrg();
  const sp = qSchema.parse(await searchParams);
  const status = sp.status ?? "ALL";
  const data = await listEnvelopes(ctx, { q: sp.q, status, page: sp.page, folderId: sp.folder, tag: sp.tag });
  const folders = await prisma.folder.findMany({ where: { orgId: ctx.org.id }, orderBy: { name: "asc" } });
  // Undelivered emails on envelopes the viewer can see.
  const failedDeliveries = await prisma.emailDelivery.findMany({
    where: { status: "FAILED", envelope: envelopeScope(ctx) },
    select: { envelopeId: true, envelope: { select: { title: true } } },
    distinct: ["envelopeId"],
    orderBy: { failedAt: "desc" },
    take: 5,
  });
  const invitations = await pendingInvitationsFor(ctx.user);
  const waitingForMe = can(ctx.role, "envelope:approve") ? await prisma.envelope.count({ where: approvalQueueWhere(ctx) }) : 0;
  const total = Object.values(data.countByStatus).reduce((a, b) => a + b, 0);
  const actionCount = (data.countByStatus.SENT ?? 0) + (data.countByStatus.VIEWED ?? 0) + (data.countByStatus.PARTIALLY_SIGNED ?? 0);
  const href = (patch: Record<string, string | undefined>) => {
    const p = new URLSearchParams();
    const merged = { q: sp.q, status: status === "ALL" ? undefined : status, folder: sp.folder, tag: sp.tag, ...patch };
    for (const [k, v] of Object.entries(merged)) if (v) p.set(k, v);
    const s = p.toString();
    return `/dashboard${s ? `?${s}` : ""}`;
  };
  const chips: { key: string; label: string; count: number }[] = [
    { key: "ALL", label: "All", count: total },
    { key: "ACTION", label: "In progress", count: actionCount },
    ...STATUS_FILTERS.map((s) => ({ key: s, label: statusLabel(s), count: data.countByStatus[s] ?? 0 })),
  ];
  const pages = Math.max(1, Math.ceil(data.total / data.pageSize));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Documents</h1>
          <p className="mt-1 text-sm text-muted-foreground">{ctx.org.name}</p>
        </div>
        <Button asChild>
          <Link href="/envelopes/new">
            <Icon name="plus" className="size-4" /> New document
          </Link>
        </Button>
      </div>

      <InvitationsBanner invitations={invitations} verified={ctx.user.emailVerified} />

      {waitingForMe > 0 && (
        <Link href="/approvals" className="flex items-center gap-3 rounded-card border border-warning/50 bg-surface p-4 text-sm hover:bg-raised" data-testid="approvals-banner">
          <Icon name="alert" className="size-5 shrink-0 text-warning" />
          <span className="flex-1">
            <span className="font-medium">
              {waitingForMe} document{waitingForMe === 1 ? "" : "s"} waiting for your approval
            </span>
            <span className="block text-muted-foreground">Nobody receives them until a Manager or Admin approves.</span>
          </span>
          <span className="text-primary">Review</span>
        </Link>
      )}

      {failedDeliveries.length > 0 && (
        <div className="flex items-start gap-3 rounded-card border border-destructive/50 bg-surface p-4 text-sm" role="alert" data-testid="dashboard-delivery-banner">
          <Icon name="alert" className="mt-0.5 size-5 shrink-0 text-destructive" />
          <div className="min-w-0">
            <div className="font-medium text-destructive">Some emails could not be delivered</div>
            <ul className="mt-1 space-y-1">
              {failedDeliveries.map((d) => (
                <li key={d.envelopeId}>
                  <Link href={`/envelopes/${d.envelopeId}`} className="inline-flex min-h-11 items-center text-foreground underline underline-offset-4">
                    {d.envelope?.title}
                  </Link>
                </li>
              ))}
            </ul>
            <p className="mt-1 text-muted-foreground">Open each envelope to see the reason and retry.</p>
          </div>
        </div>
      )}

      <form className="flex gap-2" action="/dashboard">
        {status !== "ALL" && <input type="hidden" name="status" value={status} />}
        {sp.folder && <input type="hidden" name="folder" value={sp.folder} />}
        <div className="relative flex-1">
          <Icon name="search" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input name="q" defaultValue={sp.q} placeholder="Search by title, name or email" className="pl-9" aria-label="Search" />
        </div>
        <Button type="submit" variant="outline">
          Search
        </Button>
      </form>

      <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1" role="tablist" aria-label="Filter by status">
        {chips.map((c) => (
          <Link
            key={c.key}
            href={href({ status: c.key === "ALL" ? undefined : c.key, page: undefined })}
            className={cn(
              "flex shrink-0 items-center gap-2 rounded-full border px-3 py-1.5 text-sm",
              status === c.key ? "border-primary text-primary" : "border-border text-muted-foreground hover:text-foreground",
            )}
            aria-selected={status === c.key}
            role="tab"
          >
            {c.label}
            <span className="text-xs opacity-70">{c.count}</span>
          </Link>
        ))}
      </div>

      {folders.length > 0 && (
        <div className="flex flex-wrap gap-2 text-sm">
          <Icon name="folder" className="size-4 text-muted-foreground" />
          <Link href={href({ folder: undefined })} className={cn("text-muted-foreground hover:text-foreground", !sp.folder && "text-primary")}>
            All folders
          </Link>
          {folders.map((f) => (
            <Link key={f.id} href={href({ folder: f.id })} className={cn("text-muted-foreground hover:text-foreground", sp.folder === f.id && "text-primary")}>
              {f.name}
            </Link>
          ))}
        </div>
      )}

      {data.items.length === 0 ? (
        <div className="flex flex-col items-center gap-3 rounded-card border border-border bg-surface px-6 py-16 text-center">
          <Icon name="inbox" className="size-8 text-muted-foreground" />
          <p className="font-medium">{sp.q || status !== "ALL" ? "Nothing matches" : "No documents yet"}</p>
          <p className="text-sm text-muted-foreground">Upload a PDF to send it for signature.</p>
          <Button asChild className="mt-2">
            <Link href="/envelopes/new">Upload a document</Link>
          </Button>
        </div>
      ) : (
        <ul className="divide-y divide-border overflow-hidden rounded-card border border-border bg-surface" data-testid="envelope-list">
          {data.items.map((e) => {
            const actors = e.recipients.filter((r) => r.role !== "CC");
            const done = actors.filter((r) => r.status === "COMPLETED").length;
            return (
              <li key={e.id} className="flex items-center hover:bg-raised">
                <Link
                  href={e.status === "DRAFT" ? `/envelopes/${e.id}/edit` : `/envelopes/${e.id}`}
                  className="flex min-w-0 flex-1 flex-col gap-2 py-4 pl-4 sm:flex-row sm:items-center sm:gap-4"
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium text-foreground">{e.title}</div>
                    <div className="mt-0.5 truncate text-sm text-muted-foreground">
                      {actors.length ? actors.map((r) => r.name).join(", ") : "No recipients yet"}
                      {e.folder && (
                        <span className="ml-2 inline-flex items-center gap-1 text-xs">
                          <Icon name="folder" className="size-3" />
                          {e.folder.name}
                        </span>
                      )}
                      {e.tags.length > 0 && <span className="ml-2 text-xs">#{e.tags.join(" #")}</span>}
                    </div>
                  </div>
                  <div className="flex items-center gap-3 text-sm text-muted-foreground">
                    {actors.length > 0 && e.status !== "DRAFT" && (
                      <span className="tabular-nums">
                        {done}/{actors.length} signed
                      </span>
                    )}
                    <LocalTime iso={e.updatedAt} mode="relative" className="hidden w-24 text-right sm:block" />
                    <StatusBadge status={e.status} />
                  </div>
                </Link>
                <div className="px-2">
                  <MoveToFolderMenu envelopeId={e.id} title={e.title} folderId={e.folder?.id ?? null} folders={folders.map((f) => ({ id: f.id, name: f.name }))} />
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {pages > 1 && (
        <div className="flex items-center justify-center gap-3 text-sm">
          {data.page > 1 && (
            <Link href={href({ page: String(data.page - 1) })} className="text-primary">
              Previous
            </Link>
          )}
          <span className="text-muted-foreground">
            Page {data.page} of {pages}
          </span>
          {data.page < pages && (
            <Link href={href({ page: String(data.page + 1) })} className="text-primary">
              Next
            </Link>
          )}
        </div>
      )}
    </div>
  );
}
