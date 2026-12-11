import { prisma } from "@/lib/db";
import { env } from "@/lib/env";
import { appendAudit, type AuditContext } from "@/lib/audit";
import { queueEmail, dispatch } from "@/lib/email/outbox";
import { conflict, forbidden, badRequest } from "@/lib/http";
import { requireVerifiedEmail, type OrgContext } from "@/lib/rbac";
import { can, needsApproval, parseEmailList, STAFF_ROLES } from "@/lib/roles";
import { sendEnvelope, assertSendable, userActor } from "@/lib/envelopes/service";
import type { Prisma } from "@/generated/prisma/client";

type Tx = Prisma.TransactionClient;

/** The sender is the only person on the document ("sign it myself"), so nobody else is reached. */
export function onlyRecipientIsSender(recipients: { email: string }[], senderEmail: string) {
  const me = senderEmail.trim().toLowerCase();
  return recipients.length > 0 && recipients.every((r) => r.email.trim().toLowerCase() === me);
}

/** Who is asked to approve: the organization's Managers and Admins; Super Admins only when there are none. */
async function approversFor(orgId: string, excludeUserId: string) {
  const staff = await prisma.membership.findMany({
    where: { orgId, role: { in: ["ADMIN", "MANAGER"] }, userId: { not: excludeUserId }, user: { emailVerified: true } },
    include: { user: { select: { id: true, email: true, name: true } } },
  });
  if (staff.length > 0) return { people: staff.map((m) => m.user), fallback: false };
  const supers = [...parseEmailList(env().SUPERADMIN_EMAILS)];
  const people = await prisma.user.findMany({
    where: { emailVerified: true, id: { not: excludeUserId }, OR: [{ email: { in: supers } }, { memberships: { some: { role: "SUPER_ADMIN" } } }] },
    select: { id: true, email: true, name: true },
  });
  return { people, fallback: true };
}

async function notify(tx: Tx, orgId: string, envelopeId: string, to: { email: string; name: string }[], line: string, detail?: string) {
  const ids: string[] = [];
  for (const p of to) ids.push(await queueEmail(tx, { orgId, envelopeId, toEmail: p.email, toName: p.name, type: "sender_update", payload: { line, detail: detail ?? null } }));
  return ids;
}

/**
 * The Send button: sends directly, or (Members, when the organization requires approval) submits the
 * document for approval. Returns which one happened.
 */
export async function sendOrSubmit(ctx: OrgContext, envelopeId: string, reqCtx: AuditContext) {
  const e = await prisma.envelope.findUniqueOrThrow({ where: { id: envelopeId }, include: { recipients: { select: { email: true } } } });
  const org = await prisma.org.findUniqueOrThrow({ where: { id: e.orgId }, select: { approvalRequired: true } });
  if (needsApproval({ role: ctx.role, approvalRequired: org.approvalRequired, onlyRecipientIsSender: onlyRecipientIsSender(e.recipients, ctx.user.email) })) {
    const r = await submitForApproval(ctx, envelopeId, reqCtx);
    return { submitted: true as const, noApprovers: r.noApprovers };
  }
  await sendEnvelope(ctx, envelopeId, reqCtx);
  return { submitted: false as const, noApprovers: false };
}

export async function submitForApproval(ctx: OrgContext, envelopeId: string, reqCtx: AuditContext) {
  requireVerifiedEmail(ctx);
  const envelope = await prisma.envelope.findUniqueOrThrow({ where: { id: envelopeId }, include: { recipients: true, fields: true } });
  if (envelope.status !== "DRAFT" || envelope.discardedAt) throw conflict("This document was already submitted or sent.", "already_sent");
  assertSendable(envelope);
  const approvers = await approversFor(envelope.orgId, ctx.user.id);
  const ids = await prisma.$transaction(async (tx) => {
    const res = await tx.envelope.updateMany({
      where: { id: envelopeId, status: "DRAFT", discardedAt: null },
      data: { status: "AWAITING_APPROVAL", submittedAt: new Date(), rejectedAt: null, rejectedById: null, rejectionReason: null, approvedAt: null, approvedById: null },
    });
    if (res.count === 0) throw conflict("This document was already submitted or sent.", "already_sent");
    await appendAudit(envelopeId, "envelope.submitted", userActor(ctx), reqCtx, { recipients: envelope.recipients.map((r) => ({ email: r.email, role: r.role })) }, tx);
    return notify(tx, envelope.orgId, envelopeId, approvers.people, `${ctx.user.name} asked you to approve a document`, "Check it and approve it to send it to the signers, or reject it with a reason.");
  });
  await dispatch(ids);
  return { noApprovers: approvers.people.length === 0 || approvers.fallback };
}

/** Approving sends the document to its signers at once; the Member is told. */
export async function approveEnvelope(ctx: OrgContext, envelopeId: string, reqCtx: AuditContext) {
  if (!can(ctx.role, "envelope:approve")) throw forbidden("Only Managers, Admins and Super Admins can approve documents.");
  const e = await prisma.envelope.findUniqueOrThrow({ where: { id: envelopeId }, include: { createdBy: { select: { email: true, name: true } } } });
  if (e.createdById === ctx.user.id) throw forbidden("Someone else must approve your own document.");
  if (e.status !== "AWAITING_APPROVAL") throw conflict("This document is no longer waiting for approval.", "not_awaiting_approval");
  await sendEnvelope(ctx, envelopeId, reqCtx, { approval: true });
  const ids = await prisma.$transaction((tx) => notify(tx, e.orgId, envelopeId, [e.createdBy], `${ctx.user.name} approved your document`, "It has been sent to the signers."));
  await dispatch(ids);
}

/** Rejecting returns the document to the Member as a draft, with the reason. */
export async function rejectEnvelope(ctx: OrgContext, envelopeId: string, reason: string, reqCtx: AuditContext) {
  if (!can(ctx.role, "envelope:approve")) throw forbidden("Only Managers, Admins and Super Admins can reject documents.");
  const text = reason.trim();
  if (!text) throw badRequest("Give a reason so the sender knows what to change.");
  const e = await prisma.envelope.findUniqueOrThrow({ where: { id: envelopeId }, include: { createdBy: { select: { email: true, name: true } } } });
  if (e.createdById === ctx.user.id) throw forbidden("Withdraw your own document instead.");
  const ids = await prisma.$transaction(async (tx) => {
    const res = await tx.envelope.updateMany({
      where: { id: envelopeId, status: "AWAITING_APPROVAL" },
      data: { status: "DRAFT", rejectedAt: new Date(), rejectedById: ctx.user.id, rejectionReason: text, submittedAt: null },
    });
    if (res.count === 0) throw conflict("This document is no longer waiting for approval.", "not_awaiting_approval");
    await appendAudit(envelopeId, "envelope.rejected", userActor(ctx), reqCtx, { reason: text, role: ctx.role }, tx);
    return notify(tx, e.orgId, envelopeId, [e.createdBy], `${ctx.user.name} sent your document back`, text);
  });
  await dispatch(ids);
}

/** The sender (or anyone who manages the document) takes it back to draft before anyone decides. */
export async function withdrawEnvelope(ctx: OrgContext, envelopeId: string, reqCtx: AuditContext) {
  await prisma.$transaction(async (tx) => {
    const res = await tx.envelope.updateMany({ where: { id: envelopeId, status: "AWAITING_APPROVAL" }, data: { status: "DRAFT", submittedAt: null } });
    if (res.count === 0) throw conflict("This document is no longer waiting for approval.", "not_awaiting_approval");
    await appendAudit(envelopeId, "envelope.withdrawn", userActor(ctx), reqCtx, {}, tx);
  });
}

/** Documents waiting for approval that this person may decide on (never their own). */
export function approvalQueueWhere(ctx: OrgContext): Prisma.EnvelopeWhereInput {
  const base: Prisma.EnvelopeWhereInput = { orgId: ctx.org.id, status: "AWAITING_APPROVAL", discardedAt: null, createdById: { not: ctx.user.id } };
  if (can(ctx.role, "envelope:read_all")) return base;
  // Managers: Members' documents only.
  return { ...base, createdBy: { memberships: { none: { orgId: ctx.org.id, role: { in: [...STAFF_ROLES] } } } } };
}
