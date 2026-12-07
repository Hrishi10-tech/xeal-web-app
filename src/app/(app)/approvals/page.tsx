import Link from "next/link";
import { pageOrg } from "@/lib/page-auth";
import { prisma } from "@/lib/db";
import { can } from "@/lib/roles";
import { approvalQueueWhere } from "@/lib/envelopes/approval";
import { LocalTime } from "@/components/app/local-time";
import { Icon } from "@/components/app/icons";

export const dynamic = "force-dynamic";
export const metadata = { title: "Approvals" };

/** Documents from Members waiting for a Manager, Admin or Super Admin of this organization. */
export default async function ApprovalsPage() {
  const ctx = await pageOrg();
  const canApprove = can(ctx.role, "envelope:approve");
  const items = canApprove
    ? await prisma.envelope.findMany({
        where: approvalQueueWhere(ctx),
        orderBy: { submittedAt: "asc" },
        take: 200,
        include: { createdBy: { select: { name: true, email: true } }, recipients: { select: { id: true } }, folder: { select: { name: true } } },
      })
    : [];
  // A bulk send shows once, with how many documents it holds.
  const rows: { e: (typeof items)[number]; count: number }[] = [];
  const seen = new Map<string, number>();
  for (const e of items) {
    if (e.bulkBatchId && seen.has(e.bulkBatchId)) {
      rows[seen.get(e.bulkBatchId)!].count++;
      continue;
    }
    if (e.bulkBatchId) seen.set(e.bulkBatchId, rows.length);
    rows.push({ e, count: 1 });
  }
  const mine = await prisma.envelope.findMany({
    where: { orgId: ctx.org.id, createdById: ctx.user.id, status: "AWAITING_APPROVAL", discardedAt: null },
    orderBy: { submittedAt: "desc" },
    take: 50,
    select: { id: true, title: true, submittedAt: true },
  });
  // Only Members wait for approval; others see the section only if something of theirs is still waiting
  // (for example, they were promoted after submitting).
  const showMine = !canApprove || mine.length > 0;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Approvals</h1>
        <p className="mt-1 text-sm text-muted-foreground">{ctx.org.name}</p>
      </div>

      {canApprove && (
        <section className="rounded-card border border-border bg-surface" aria-labelledby="queue-title">
          <h2 id="queue-title" className="border-b border-border px-4 py-3 text-sm font-semibold">
            Waiting for you · {items.length}
          </h2>
          {rows.length === 0 ? (
            <p className="px-4 py-6 text-sm text-muted-foreground">Nothing is waiting. Documents Members submit appear here.</p>
          ) : (
            <ul className="divide-y divide-border" data-testid="approval-queue">
              {rows.map(({ e, count }) => (
                <li key={e.id}>
                  <Link href={`/envelopes/${e.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-raised">
                    <Icon name="file" className="size-4 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">
                        {e.title}
                        {count > 1 && <span className="text-muted-foreground"> · bulk send of {count}</span>}
                      </span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {e.createdBy.name} · {e.recipients.length} recipient{e.recipients.length === 1 ? "" : "s"}
                        {e.folder ? ` · ${e.folder.name}` : ""} · submitted <LocalTime iso={e.submittedAt} mode="relative" />
                      </span>
                    </span>
                    <span className="text-sm text-primary">Review</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {showMine && (
        <section className="rounded-card border border-border bg-surface" aria-labelledby="mine-title">
          <h2 id="mine-title" className="border-b border-border px-4 py-3 text-sm font-semibold">
            Your documents waiting · {mine.length}
          </h2>
          {mine.length === 0 ? (
            <p className="px-4 py-6 text-sm text-muted-foreground">None of your documents are waiting for approval.</p>
          ) : (
            <ul className="divide-y divide-border">
              {mine.map((e) => (
                <li key={e.id}>
                  <Link href={`/envelopes/${e.id}`} className="flex items-center gap-3 px-4 py-3 text-sm hover:bg-raised">
                    <span className="min-w-0 flex-1 truncate">{e.title}</span>
                    <span className="text-xs text-muted-foreground">
                      submitted <LocalTime iso={e.submittedAt} mode="relative" />
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
