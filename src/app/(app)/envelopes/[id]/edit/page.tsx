import { redirect } from "next/navigation";
import { pageOrg, pageGuard } from "@/lib/page-auth";
import { requireEnvelope } from "@/lib/rbac";
import { envelopeDetail } from "@/lib/envelopes/views";
import { storage } from "@/lib/storage";
import { EnvelopeEditor, type EditorInitial } from "@/components/editor/envelope-editor";
import { prisma } from "@/lib/db";
import type { PageMeta } from "@/components/pdf/pdf-pages";
import { needsApproval } from "@/lib/roles";

export const dynamic = "force-dynamic";
export const metadata = { title: "Prepare" };

export default async function EditEnvelopePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await pageOrg();
  const envelope = await pageGuard(() => requireEnvelope(ctx, id, "manage"));
  if (envelope.status !== "DRAFT") redirect(`/envelopes/${id}`);
  const e = await envelopeDetail(id);
  const doc = e.documents[0];
  const template = e.source === "template_edit" && e.templateId ? await prisma.template.findUnique({ where: { id: e.templateId }, select: { id: true, name: true } }) : null;
  const initial: EditorInitial = {
    id: e.id,
    title: e.title,
    message: e.message,
    routing: e.routing,
    expiresAt: e.expiresAt?.toISOString() ?? null,
    reminderEveryDays: e.reminderEveryDays,
    notifyOnSign: e.notifyOnSign,
    selfSign: e.selfSign,
    recipients: e.recipients.map((r) => ({
      key: r.id,
      id: r.id,
      name: r.name,
      email: r.email,
      role: r.role,
      routingOrder: r.routingOrder,
      hasAccessCode: Boolean(r.accessCodeHash),
      phone: r.phone,
      isSelf: r.userId === ctx.user.id,
    })),
    fields: e.fields.map((f) => ({
      key: f.id,
      recipientKey: f.recipientId,
      type: f.type,
      page: f.page,
      x: f.x,
      y: f.y,
      w: f.w,
      h: f.h,
      required: f.required,
      label: f.label,
      options: f.options,
    })),
    documentUrl: await storage().signedUrl(doc.storageKey, { ttlSeconds: 3600, contentType: "application/pdf" }),
    pages: doc.pages as unknown as PageMeta[],
    me: { name: ctx.user.name, email: ctx.user.email },
    templateEdit: template,
    approval: needsApproval({ role: ctx.role, approvalRequired: Boolean(ctx.org.approvalRequired), onlyRecipientIsSender: false }),
    rejection: e.rejectionReason
      ? { by: (e.rejectedById ? (await prisma.user.findUnique({ where: { id: e.rejectedById }, select: { name: true } }))?.name : null) ?? "An approver", reason: e.rejectionReason }
      : null,
  };
  return <EnvelopeEditor initial={initial} />;
}
