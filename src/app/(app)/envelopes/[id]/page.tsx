import Link from "next/link";
import { redirect } from "next/navigation";
import { pageOrg, pageGuard } from "@/lib/page-auth";
import { requireEnvelope, canAccessEnvelope } from "@/lib/rbac";
import { envelopeDetail } from "@/lib/envelopes/views";
import { loadChain } from "@/lib/audit";
import { verifyChain } from "@/lib/audit-chain";
import { activeRecipients } from "@/lib/routing";
import { StatusBadge } from "@/components/app/status-badge";
import { LocalTime } from "@/components/app/local-time";
import { DownloadButton, VoidButton, RecipientActions, AttachmentLink } from "@/components/app/envelope-actions";
import { OrganizeCard } from "@/components/app/organize-card";
import { EmailChip, EmailActivity, type DeliveryView } from "@/components/app/email-status";
import { EnvelopePreview } from "@/components/app/envelope-preview";
import { storage } from "@/lib/storage";
import type { PageMeta } from "@/components/pdf/pdf-pages";
import { prisma } from "@/lib/db";
import { Icon } from "@/components/app/icons";
import { cn } from "@/lib/utils";
import { ApprovalCard } from "@/components/app/approval-card";
import { can } from "@/lib/roles";
import { logPlatform } from "@/lib/platform-audit";

export const dynamic = "force-dynamic";
export const metadata = { title: "Envelope" };

const EVENT_LABELS: Record<string, string> = {
  "envelope.created": "Envelope created",
  "document.uploaded": "Document uploaded",
  "envelope.sent": "Sent",
  "recipient.notified": "Email queued",
  "email.sent": "Email accepted by mail server",
  "email.failed": "Email failed",
  "recipient.viewed": "Viewed",
  "recipient.access_code_passed": "Access code passed",
  "recipient.access_code_failed": "Access code failed",
  "recipient.otp_sent": "Verification code sent",
  "recipient.otp_passed": "Identity verified",
  "recipient.otp_failed": "Verification code failed",
  "recipient.consented": "Accepted e-sign disclosure",
  "recipient.signed": "Signed",
  "recipient.approved": "Approved",
  "recipient.declined": "Declined",
  "recipient.reassigned": "Reassigned",
  "recipient.reminded": "Reminder sent",
  "recipient.resent": "Link resent",
  "recipient.reauthenticated": "Re-authenticated to sign",
  "envelope.submitted": "Submitted for approval",
  "envelope.approved": "Approved",
  "envelope.rejected": "Sent back by approver",
  "envelope.withdrawn": "Withdrawn from approval",
  "envelope.voided": "Voided",
  "envelope.declined": "Declined",
  "envelope.expired": "Expired",
  "document.sealed": "PDF sealed",
  "envelope.completed": "Completed",
  "document.emailed": "Final PDF emailed",
};

export default async function EnvelopePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await pageOrg();
  const envelope = await pageGuard(() => requireEnvelope(ctx, id, "read"));
  if (envelope.status === "DRAFT") redirect(`/envelopes/${id}/edit`);
  const e = await envelopeDetail(id);
  const chain = await loadChain(id);
  const verification = verifyChain(chain);
  const canManage = await canAccessEnvelope(ctx, envelope, "manage");
  // A Super Admin reading another organization's document is recorded in the service-wide log.
  if (ctx.superAdmin && !ctx.member) await logPlatform(ctx.user, "envelope.viewed", { orgId: ctx.org.id, targetId: id, detail: { title: envelope.title } });
  const awaiting = e.status === "AWAITING_APPROVAL";
  const batchSize = awaiting && e.bulkBatchId && can(ctx.role, "envelope:approve")
    ? await prisma.envelope.count({ where: { orgId: ctx.org.id, bulkBatchId: e.bulkBatchId, status: "AWAITING_APPROVAL", discardedAt: null } })
    : 0;
  const inFlight = ["SENT", "VIEWED", "PARTIALLY_SIGNED"].includes(e.status);
  const active = new Set(activeRecipients(e.routing, e.recipients).map((r) => r.id));
  const doc = e.documents[0];
  const folders = await prisma.folder.findMany({ where: { orgId: ctx.org.id }, orderBy: { name: "asc" } });
  const deliveries: DeliveryView[] = (
    await prisma.emailDelivery.findMany({ where: { envelopeId: id }, orderBy: { queuedAt: "desc" } })
  ).map((d) => ({
    id: d.id,
    recipientId: d.recipientId,
    toEmail: d.toEmail,
    toName: d.toName,
    type: d.type,
    status: d.status,
    attempts: d.attempts,
    lastError: d.lastError,
    queuedAt: d.queuedAt.toISOString(),
    sentAt: d.sentAt?.toISOString() ?? null,
    failedAt: d.failedAt?.toISOString() ?? null,
  }));
  // Latest signing-related email per recipient drives the chip.
  const chipFor = (rid: string) => deliveries.find((d) => d.recipientId === rid && ["sign_request", "reminder", "cc_notice"].includes(d.type)) ?? null;
  const failed = deliveries.filter((d) => d.status === "FAILED");
  const recipientIndex = new Map(e.recipients.map((r, i) => [r.id, i + 1]));
  const previewUrl = await storage().signedUrl(doc.storageKey, { ttlSeconds: 1800, contentType: "application/pdf" });

  return (
    <div className="space-y-6">
      <Link href="/dashboard" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <Icon name="arrowLeft" className="size-4" /> Documents
      </Link>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="truncate text-2xl font-semibold">{e.title}</h1>
            <StatusBadge status={e.status} />
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            From {e.createdBy.name} · {awaiting ? <>submitted <LocalTime iso={e.submittedAt} /></> : <>sent <LocalTime iso={e.sentAt} /></>}
            {e.completedAt && (
              <>
                {" "}
                · completed <LocalTime iso={e.completedAt} />
              </>
            )}
            {e.expiresAt && inFlight && (
              <>
                {" "}
                · expires <LocalTime iso={e.expiresAt} mode="date" />
              </>
            )}
          </p>
          {e.voidReason && <p className="mt-2 text-sm text-muted-foreground">Void reason: {e.voidReason}</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          {e.status === "COMPLETED" && <DownloadButton envelopeId={e.id} kind="sealed" label="Signed PDF" />}
          <DownloadButton envelopeId={e.id} kind="original" label="Original" />
          {canManage && inFlight && <VoidButton envelopeId={e.id} />}
        </div>
      </div>

      {awaiting && (
        <ApprovalCard
          envelopeId={e.id}
          submittedBy={e.createdBy.name}
          submittedAt={e.submittedAt?.toISOString() ?? null}
          canDecide={canManage && can(ctx.role, "envelope:approve") && e.createdById !== ctx.user.id}
          canWithdraw={e.createdById === ctx.user.id}
          batchSize={batchSize}
        />
      )}

      {failed.length > 0 && (
        <div className="flex items-start gap-3 rounded-card border border-destructive/50 bg-surface p-4 text-sm" role="alert" data-testid="delivery-failed-banner">
          <Icon name="alert" className="mt-0.5 size-5 shrink-0 text-destructive" />
          <div>
            <div className="font-medium text-destructive">
              {failed.length} email{failed.length === 1 ? "" : "s"} could not be delivered
            </div>
            <p className="text-muted-foreground">
              {failed.map((d) => d.toEmail).join(", ")}. Check the address, then use Retry below.
            </p>
          </div>
        </div>
      )}

      <section className="rounded-card border border-border bg-surface">
        <h2 className="border-b border-border px-4 py-3 text-sm font-semibold">
          Recipients · {e.routing === "SEQUENTIAL" ? "in order" : "in parallel"}
        </h2>
        <ul className="divide-y divide-border" data-testid="recipient-list">
          {e.recipients.map((r) => (
            <li key={r.id} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center">
              <div className="flex min-w-0 flex-1 items-center gap-3">
                <span className="flex size-8 shrink-0 items-center justify-center rounded-full border border-border text-xs text-muted-foreground">
                  {e.routing === "SEQUENTIAL" ? r.routingOrder : <Icon name="user" className="size-4" />}
                </span>
                <div className="min-w-0">
                  <div className="truncate font-medium">
                    {r.name} <span className="text-xs font-normal text-muted-foreground">· {r.role.toLowerCase()}</span>
                  </div>
                  <div className="truncate text-sm text-muted-foreground">{r.email}</div>
                  <div className="mt-1">
                    <EmailChip envelopeId={e.id} delivery={chipFor(r.id)} canManage={canManage} />
                  </div>
                  {r.declineReason && <div className="text-sm text-destructive">Declined: {r.declineReason}</div>}
                  {r.attachments.length > 0 && (
                    <div className="mt-1 flex flex-wrap gap-2">
                      {r.attachments.map((a) => (
                        <AttachmentLink key={a.id} envelopeId={e.id} attachmentId={a.id} name={a.name} />
                      ))}
                    </div>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-2">
                {canManage && inFlight && active.has(r.id) && <RecipientActions envelopeId={e.id} recipient={{ id: r.id, name: r.name, email: r.email }} />}
                <StatusBadge
                  status={r.status === "COMPLETED" ? "COMPLETED" : r.status}
                  label={r.status === "COMPLETED" ? (r.role === "APPROVER" ? "Approved" : r.role === "CC" ? "Copied" : "Signed") : r.status === "SENT" ? "Awaiting" : undefined}
                />
              </div>
            </li>
          ))}
        </ul>
      </section>

      <section className="space-y-4 rounded-card border border-border bg-surface p-4">
        <h2 className="text-sm font-semibold">Settings</h2>
        <dl className="grid gap-3 text-sm sm:grid-cols-3">
          <div>
            <dt className="text-muted-foreground">Expires</dt>
            <dd>{e.expiresAt ? <LocalTime iso={e.expiresAt} mode="date" /> : "Never"}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Automatic reminders</dt>
            <dd>{e.reminderEveryDays ? `Every ${e.reminderEveryDays} day${e.reminderEveryDays === 1 ? "" : "s"}` : "Off"}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Tell me when someone signs</dt>
            <dd>{e.notifyOnSign ? "On" : "Off"}</dd>
          </div>
        </dl>
        {e.message && (
          <div>
            <div className="text-sm text-muted-foreground">Message to recipients</div>
            <p className="mt-1 whitespace-pre-line border-l-2 border-primary pl-3 text-sm">{e.message}</p>
          </div>
        )}
        <EnvelopePreview
          url={previewUrl}
          pages={doc.pages as unknown as PageMeta[]}
          fields={e.fields.map((f) => ({ id: f.id, type: f.type, page: f.page, x: f.x, y: f.y, w: f.w, h: f.h, recipientIndex: recipientIndex.get(f.recipientId) ?? 0, filled: Boolean(f.value) }))}
        />
      </section>

      <section className="rounded-card border border-border bg-surface">
        <h2 className="border-b border-border px-4 py-3 text-sm font-semibold">Email activity</h2>
        <EmailActivity envelopeId={e.id} items={deliveries} canManage={canManage} />
      </section>

      <section className="grid gap-4 md:grid-cols-3">
        <OrganizeCard envelopeId={e.id} folderId={e.folderId} tags={e.tags} folders={folders.map((f) => ({ id: f.id, name: f.name }))} canManage={canManage} />
        <div className="rounded-card border border-border bg-surface p-4">
          <h2 className="text-sm font-semibold">Document</h2>
          <dl className="mt-3 space-y-2 text-sm">
            <div>
              <dt className="text-muted-foreground">File</dt>
              <dd className="truncate">{doc.name} · {doc.pageCount} page{doc.pageCount === 1 ? "" : "s"}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Original SHA-256</dt>
              <dd className="break-all font-mono text-xs">{doc.sha256}</dd>
            </div>
            {e.sealedSha256 && (
              <div>
                <dt className="text-muted-foreground">Sealed PDF SHA-256</dt>
                <dd className="break-all font-mono text-xs" data-testid="sealed-sha">{e.sealedSha256}</dd>
              </div>
            )}
          </dl>
        </div>
        <div className="rounded-card border border-border bg-surface p-4">
          <h2 className="text-sm font-semibold">Audit integrity</h2>
          <div className={cn("mt-3 flex items-center gap-2 text-sm", verification.valid ? "text-primary" : "text-destructive")} data-testid="chain-status">
            <Icon name={verification.valid ? "shield" : "alert"} className="size-5" />
            {verification.valid ? `Hash chain intact · ${chain.length} events` : `Chain broken at event #${verification.brokenAt}: ${verification.reason}`}
          </div>
          <p className="mt-2 break-all font-mono text-xs text-muted-foreground">head {chain.at(-1)?.hash}</p>
        </div>
      </section>

      <section className="rounded-card border border-border bg-surface">
        <h2 className="border-b border-border px-4 py-3 text-sm font-semibold">Audit trail</h2>
        <ol className="divide-y divide-border" data-testid="audit-trail">
          {chain.map((ev) => (
            <li key={ev.seq} className="grid gap-1 px-4 py-3 text-sm sm:grid-cols-[2rem_1fr_auto] sm:gap-3">
              <span className="text-xs text-muted-foreground">#{ev.seq}</span>
              <div className="min-w-0">
                <div className="font-medium" data-event={ev.type}>{EVENT_LABELS[ev.type] ?? ev.type}</div>
                <div className="truncate text-xs text-muted-foreground">
                  {ev.actorName ?? ev.actorType}
                  {ev.actorEmail ? ` <${ev.actorEmail}>` : ""} · IP {ev.ip ?? "—"}
                </div>
                <div className="truncate font-mono text-[10px] text-muted-foreground/70">{ev.hash}</div>
              </div>
              <LocalTime iso={ev.createdAt} className="text-xs text-muted-foreground sm:text-right" />
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}
