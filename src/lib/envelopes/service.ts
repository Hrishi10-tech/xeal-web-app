import { prisma } from "@/lib/db";
import { env } from "@/lib/env";
import { appendAudit, type AuditActor, type AuditContext } from "@/lib/audit";
import { hashToken, sha256Hex, hashSecret } from "@/lib/crypto";
import { storage, contentAddressedKey } from "@/lib/storage";
import { inspectPdf } from "@/lib/pdf/inspect";
import { enqueueCompletion } from "@/lib/jobs/boss";
import { queueEmail, dispatch } from "@/lib/email/outbox";
import { revokeTokens } from "@/lib/envelopes/tokens";
export { mintSigningToken, mintSigningTokenIfActive, revokeTokens } from "@/lib/envelopes/tokens";
import { emitWebhook } from "@/lib/webhooks";
import {
  deriveStatus,
  recipientsToNotify,
  allActorsComplete,
  validateRecipients,
  type RoutingRecipient,
} from "@/lib/routing";
import { badRequest, conflict, HttpError } from "@/lib/http";
import { requireVerifiedEmail, type OrgContext } from "@/lib/rbac";
import type {
  Envelope,
  Recipient,
  FieldType,
  RecipientRole,
  RoutingMode,
  Prisma,
} from "@/generated/prisma/client";

export const userActor = (ctx: OrgContext): AuditActor => ({ type: "user", id: ctx.user.id, email: ctx.user.email, name: ctx.user.name });
export const recipientActor = (r: Pick<Recipient, "id" | "email" | "name">): AuditActor => ({ type: "recipient", id: r.id, email: r.email, name: r.name });
export const systemActor: AuditActor = { type: "system", name: "Xeal" };

const TERMINAL = new Set(["COMPLETED", "DECLINED", "VOIDED", "EXPIRED"]);
export const isTerminal = (status: string) => TERMINAL.has(status);

// ───────────── Create ─────────────

export async function storeOriginalPdf(orgId: string, buf: Buffer) {
  const info = await inspectPdf(buf, env().MAX_UPLOAD_MB * 1024 * 1024);
  const sha256 = sha256Hex(buf);
  const key = contentAddressedKey("originals", orgId, sha256, "pdf");
  const s = storage();
  // Content-addressed + immutable: identical bytes map to the same key; never overwritten.
  if (!(await s.exists(key))) await s.put(key, buf, { contentType: "application/pdf", immutable: true });
  return { key, sha256, ...info };
}

export async function createEnvelopeFromPdf(
  ctx: OrgContext,
  input: { buf: Buffer; filename: string; title?: string; selfSign?: boolean; sourceType?: "pdf" | "docx"; source?: string },
  reqCtx: AuditContext,
) {
  const stored = await storeOriginalPdf(ctx.org.id, input.buf);
  const title = (input.title || input.filename.replace(/\.(pdf|docx)$/i, "")).slice(0, 200) || "Untitled";
  const envelope = await prisma.$transaction(async (tx) => {
    const e = await tx.envelope.create({
      data: {
        orgId: ctx.org.id,
        createdById: ctx.user.id,
        title,
        selfSign: Boolean(input.selfSign),
        part11: ctx.org.part11Enabled,
        source: input.source ?? "app",
        documents: {
          create: {
            orgId: ctx.org.id,
            name: input.filename.slice(0, 200),
            storageKey: stored.key,
            sha256: stored.sha256,
            sizeBytes: input.buf.length,
            pageCount: stored.pageCount,
            pages: stored.pages as unknown as Prisma.InputJsonValue,
            sourceType: input.sourceType ?? "pdf",
          },
        },
        recipients: input.selfSign
          ? { create: { name: ctx.user.name, email: ctx.user.email, role: "SIGNER", routingOrder: 1, userId: ctx.user.id } }
          : undefined,
      },
    });
    await appendAudit(e.id, "envelope.created", userActor(ctx), reqCtx, { title, selfSign: Boolean(input.selfSign) }, tx);
    await appendAudit(e.id, "document.uploaded", userActor(ctx), reqCtx, { name: input.filename, sha256: stored.sha256, pages: stored.pageCount, bytes: input.buf.length }, tx);
    return e;
  });
  return envelope;
}

// ───────────── Draft editing ─────────────

export interface DraftRecipientInput {
  key: string; // client-side key used to link fields
  id?: string;
  name: string;
  email: string;
  role: RecipientRole;
  routingOrder: number;
  accessCode?: string | null;
  keepAccessCode?: boolean;
  phone?: string | null;
}

export interface DraftFieldInput {
  recipientKey: string;
  type: FieldType;
  page: number;
  x: number;
  y: number;
  w: number;
  h: number;
  required: boolean;
  label?: string | null;
  options?: string[];
}

export interface DraftInput {
  title: string;
  message?: string | null;
  routing: RoutingMode;
  expiresAt?: Date | null;
  reminderEveryDays?: number | null;
  notifyOnSign?: boolean;
  recipients: DraftRecipientInput[];
  fields: DraftFieldInput[];
  folderId?: string | null;
  tags?: string[];
}

/** Replaces recipients and fields of a DRAFT envelope atomically. */
export async function saveDraft(envelope: Envelope, input: DraftInput, pageCount: number) {
  if (envelope.status !== "DRAFT") throw conflict("Only drafts can be edited. Void and resend to change a sent envelope.", "not_draft");
  const keys = new Set(input.recipients.map((r) => r.key));
  for (const f of input.fields) {
    if (!keys.has(f.recipientKey)) throw badRequest("A field is assigned to an unknown recipient");
    if (f.page < 0 || f.page >= pageCount) throw badRequest("A field is on a page that does not exist");
    if (f.x < 0 || f.y < 0 || f.x + f.w > 1.0001 || f.y + f.h > 1.0001) throw badRequest("A field is outside the page");
    if (f.type === "DROPDOWN" && (!f.options || f.options.length === 0)) throw badRequest("Dropdown fields need at least one option");
  }
  const emails = input.recipients.map((r) => r.email.toLowerCase());
  return prisma.$transaction(async (tx) => {
    const existing = await tx.recipient.findMany({ where: { envelopeId: envelope.id } });
    await tx.field.deleteMany({ where: { envelopeId: envelope.id } });
    await tx.recipient.deleteMany({ where: { envelopeId: envelope.id } });
    const idByKey = new Map<string, string>();
    for (const r of input.recipients) {
      const prev = r.id ? existing.find((e) => e.id === r.id) : undefined;
      const accessCodeHash = r.accessCode ? hashSecret(r.accessCode) : r.keepAccessCode ? prev?.accessCodeHash ?? null : null;
      const created = await tx.recipient.create({
        data: {
          envelopeId: envelope.id,
          name: r.name.trim(),
          email: r.email.trim().toLowerCase(),
          phone: r.phone || null,
          role: r.role,
          routingOrder: input.routing === "PARALLEL" ? 1 : r.routingOrder,
          accessCodeHash,
          userId: envelope.selfSign && prev?.userId ? prev.userId : null,
          roleName: prev?.roleName ?? null,
        },
      });
      idByKey.set(r.key, created.id);
    }
    if (input.fields.length) {
      await tx.field.createMany({
        data: input.fields.map((f) => ({
          envelopeId: envelope.id,
          recipientId: idByKey.get(f.recipientKey)!,
          type: f.type,
          page: f.page,
          x: f.x,
          y: f.y,
          w: f.w,
          h: f.h,
          required: f.type === "SIGNATURE" || f.type === "DATE_SIGNED" ? true : f.required,
          label: f.label ?? null,
          options: f.options ?? [],
        })),
      });
    }
    void emails;
    return tx.envelope.update({
      where: { id: envelope.id },
      data: {
        title: input.title.slice(0, 200),
        message: input.message?.slice(0, 5000) ?? null,
        routing: input.routing,
        expiresAt: input.expiresAt ?? null,
        reminderEveryDays: input.reminderEveryDays ?? null,
        notifyOnSign: input.notifyOnSign,
        // Folder/tags are organizational metadata, edited separately; only touch them when provided.
        folderId: input.folderId === undefined ? undefined : input.folderId,
        tags: input.tags === undefined ? undefined : input.tags,
      },
    });
  });
}

// ───────────── Send & routing ─────────────

function toRouting(r: Recipient): RoutingRecipient {
  return { id: r.id, role: r.role, routingOrder: r.routingOrder, status: r.status };
}

/** Checks an envelope is complete enough to go to signers (also run before it is submitted for approval). */
export function assertSendable(envelope: Envelope & { recipients: Recipient[]; fields: { recipientId: string; type: FieldType }[] }) {
  if (envelope.expiresAt && envelope.expiresAt < new Date()) throw badRequest("The expiry date is in the past.");
  const idx = new Map(envelope.recipients.map((r, i) => [r.id, i]));
  const errors = validateRecipients(
    envelope.recipients.map((r) => ({ email: r.email, name: r.name, role: r.role, routingOrder: r.routingOrder })),
    envelope.fields.map((f) => ({ recipientIndex: idx.get(f.recipientId)!, type: f.type })),
  );
  if (errors.length) throw new HttpError(400, errors.map((e) => e.message).join(" "), "invalid_envelope", { errors });
}

/**
 * Sends a draft to its signers. With `approval`, sends an envelope waiting for approval instead: the caller
 * (a Manager, Admin or Super Admin) is recorded as the approver in the same transaction.
 */
export async function sendEnvelope(ctx: OrgContext, envelopeId: string, reqCtx: AuditContext, opts: { approval?: boolean } = {}) {
  requireVerifiedEmail(ctx);
  const envelope = await prisma.envelope.findUniqueOrThrow({
    where: { id: envelopeId },
    include: { recipients: true, fields: true, documents: true },
  });
  const from = opts.approval ? "AWAITING_APPROVAL" : "DRAFT";
  if (envelope.status !== from || envelope.discardedAt) {
    throw opts.approval ? conflict("This document is no longer waiting for approval.", "not_awaiting_approval") : conflict("This envelope was already sent.", "already_sent");
  }
  assertSendable(envelope);

  const now = new Date();
  const result = await prisma.$transaction(async (tx) => {
    const updated = await tx.envelope.updateMany({
      where: { id: envelopeId, status: from, discardedAt: null },
      data: { status: "SENT", sentAt: now, ...(opts.approval ? { approvedAt: now, approvedById: ctx.user.id } : {}) },
    });
    if (updated.count === 0) throw opts.approval ? conflict("This document is no longer waiting for approval.", "not_awaiting_approval") : conflict("This envelope was already sent.", "already_sent");
    if (opts.approval) await appendAudit(envelopeId, "envelope.approved", userActor(ctx), reqCtx, { role: ctx.role }, tx);
    await appendAudit(envelopeId, "envelope.sent", userActor(ctx), reqCtx, {
      routing: envelope.routing,
      recipients: envelope.recipients.map((r) => ({ email: r.email, role: r.role, order: r.routingOrder })),
      expiresAt: envelope.expiresAt?.toISOString() ?? null,
    }, tx);
    const ids: string[] = [];
    // CC recipients are told up front.
    for (const cc of envelope.recipients.filter((r) => r.role === "CC")) {
      await tx.recipient.update({ where: { id: cc.id }, data: { status: "SENT", sentAt: now } });
      if (envelope.selfSign) continue;
      const id = await queueEmail(tx, { orgId: envelope.orgId, envelopeId, recipientId: cc.id, toEmail: cc.email, toName: cc.name, type: "cc_notice" });
      await appendAudit(envelopeId, "recipient.notified", systemActor, {}, { recipientId: cc.id, email: cc.email, role: cc.role, deliveryId: id, state: "queued" }, tx);
      ids.push(id);
    }
    const adv = await advanceRouting(envelopeId, tx);
    return { notified: adv.notified, ids: [...ids, ...adv.deliveryIds] };
  });
  await dispatch(result.ids);
  await emitWebhook(envelope.orgId, "envelope.sent", { envelopeId, title: envelope.title });
  return { notified: result.notified };
}

/**
 * Inside the caller's transaction: marks every recipient whose routing turn has come as SENT and writes
 * their sign-request email to the outbox. Idempotent: recipients already SENT are skipped.
 * `recipient.notified` means "queued"; `email.sent` is appended later, when the SMTP server accepts it.
 */
export async function advanceRouting(envelopeId: string, tx: Prisma.TransactionClient) {
  const envelope = await tx.envelope.findUniqueOrThrow({ where: { id: envelopeId }, include: { recipients: true } });
  if (isTerminal(envelope.status) || envelope.status === "DRAFT" || envelope.status === "AWAITING_APPROVAL") return { notified: [] as string[], deliveryIds: [] as string[] };
  const due = recipientsToNotify(envelope.routing, envelope.recipients.map(toRouting));
  const now = new Date();
  const notified: string[] = [];
  const deliveryIds: string[] = [];
  for (const d of due) {
    const r = envelope.recipients.find((x) => x.id === d.id)!;
    const res = await tx.recipient.updateMany({ where: { id: r.id, status: "CREATED" }, data: { status: "SENT", sentAt: now } });
    if (res.count === 0) continue;
    notified.push(r.id);
    // "Sign it myself": the sender is redirected straight into signing; no email.
    if (envelope.selfSign && r.userId === envelope.createdById) {
      await appendAudit(envelopeId, "recipient.notified", systemActor, {}, { recipientId: r.id, email: r.email, role: r.role, channel: "self" }, tx);
      continue;
    }
    const id = await queueEmail(tx, { orgId: envelope.orgId, envelopeId, recipientId: r.id, toEmail: r.email, toName: r.name, type: "sign_request" });
    deliveryIds.push(id);
    await appendAudit(envelopeId, "recipient.notified", systemActor, {}, { recipientId: r.id, email: r.email, role: r.role, order: r.routingOrder, deliveryId: id, state: "queued" }, tx);
  }
  return { notified, deliveryIds };
}

export async function refreshStatus(envelopeId: string, tx: Prisma.TransactionClient | typeof prisma = prisma) {
  const e = await tx.envelope.findUniqueOrThrow({ where: { id: envelopeId }, include: { recipients: true } });
  const next = deriveStatus(e.status, e.recipients.map(toRouting));
  // COMPLETED is set by the completion pipeline once the PDF is sealed, not here.
  if (next !== e.status && next !== "COMPLETED") {
    await tx.envelope.update({ where: { id: envelopeId }, data: { status: next, declinedAt: next === "DECLINED" ? new Date() : undefined } });
  }
  return next;
}

// ───────────── Sender actions ─────────────

export async function voidEnvelope(ctx: OrgContext, envelope: Envelope, reason: string, reqCtx: AuditContext) {
  if (envelope.status === "DRAFT") throw conflict("Drafts can be deleted instead of voided.");
  if (envelope.status === "AWAITING_APPROVAL") throw conflict("This document has not been sent yet. Withdraw it instead.");
  if (isTerminal(envelope.status)) throw conflict(`This envelope is already ${envelope.status.toLowerCase()}.`);
  const ids = await prisma.$transaction(async (tx) => {
    const res = await tx.envelope.updateMany({
      where: { id: envelope.id, status: { notIn: ["COMPLETED", "DECLINED", "VOIDED", "EXPIRED"] } },
      data: { status: "VOIDED", voidedAt: new Date(), voidReason: reason },
    });
    if (res.count === 0) throw conflict("This envelope can no longer be voided.");
    const rs = await tx.recipient.findMany({ where: { envelopeId: envelope.id } });
    await revokeTokens(rs.map((r) => r.id), tx);
    await appendAudit(envelope.id, "envelope.voided", userActor(ctx), reqCtx, { reason }, tx);
    // One email per already-notified person.
    const out: string[] = [];
    for (const r of rs.filter((x) => x.sentAt)) {
      out.push(await queueEmail(tx, { orgId: envelope.orgId, envelopeId: envelope.id, recipientId: r.id, toEmail: r.email, toName: r.name, type: "voided", payload: { reason } }));
    }
    return out;
  });
  await dispatch(ids);
  await emitWebhook(envelope.orgId, "envelope.voided", { envelopeId: envelope.id, reason });
}

export async function resendToRecipient(ctx: OrgContext | null, envelope: Envelope, recipientId: string, reqCtx: AuditContext, reminder = false) {
  if (isTerminal(envelope.status) || envelope.status === "DRAFT" || envelope.status === "AWAITING_APPROVAL") throw conflict("Only in-progress envelopes can be resent.");
  const r = await prisma.recipient.findFirst({ where: { id: recipientId, envelopeId: envelope.id } });
  if (!r) throw badRequest("Unknown recipient");
  if (r.role === "CC" || r.status === "COMPLETED" || r.status === "DECLINED" || r.status === "CREATED") {
    throw conflict("This recipient has nothing to act on right now.");
  }
  const id = await prisma.$transaction(async (tx) => {
    if (reminder) await tx.recipient.update({ where: { id: r.id }, data: { lastRemindedAt: new Date(), reminderCount: { increment: 1 } } });
    const deliveryId = await queueEmail(tx, { orgId: envelope.orgId, envelopeId: envelope.id, recipientId: r.id, toEmail: r.email, toName: r.name, type: reminder ? "reminder" : "sign_request" });
    await appendAudit(envelope.id, reminder ? "recipient.reminded" : "recipient.resent", ctx ? userActor(ctx) : systemActor, reqCtx, { recipientId: r.id, email: r.email, deliveryId, state: "queued" }, tx);
    return deliveryId;
  });
  await dispatch([id]);
  return id;
}

/** Sender-side correction or signer-initiated reassignment: replaces who acts for a pending recipient. */
export async function reassignRecipient(
  envelope: Envelope,
  recipientId: string,
  to: { name: string; email: string },
  actor: AuditActor,
  reqCtx: AuditContext,
  reason?: string,
) {
  if (isTerminal(envelope.status) || envelope.status === "DRAFT" || envelope.status === "AWAITING_APPROVAL") throw conflict("Only in-progress envelopes can be reassigned.");
  const r = await prisma.recipient.findFirst({ where: { id: recipientId, envelopeId: envelope.id } });
  if (!r || r.role === "CC") throw badRequest("Unknown recipient");
  if (r.status === "COMPLETED" || r.status === "DECLINED") throw conflict("This recipient already finished.");
  const email = to.email.trim().toLowerCase();
  const id = await prisma.$transaction(async (tx) => {
    await revokeTokens([r.id], tx);
    await tx.recipient.update({
      where: { id: r.id },
      data: {
        name: to.name.trim(),
        email,
        reassignedFromId: r.reassignedFromId ?? r.id,
        status: r.status === "CREATED" ? "CREATED" : "SENT",
        viewedAt: null,
        otpVerifiedAt: null,
        consentedAt: null,
        otpHash: null,
        otpAttempts: 0,
        userId: null,
      },
    });
    // Previously filled values belong to the old person; clear them.
    await tx.field.updateMany({ where: { recipientId: r.id }, data: { value: null, filledAt: null } });
    await appendAudit(envelope.id, "recipient.reassigned", actor, reqCtx, { recipientId: r.id, from: { name: r.name, email: r.email }, to: { name: to.name, email }, reason: reason ?? null }, tx);
    await refreshStatus(envelope.id, tx);
    // Pending deliveries to the old address must not go out any more.
    await tx.emailDelivery.updateMany({ where: { recipientId: r.id, status: "QUEUED", type: { in: ["sign_request", "reminder"] } }, data: { status: "CANCELLED", lastError: "Recipient was reassigned" } });
    if (r.status === "CREATED") return null;
    return queueEmail(tx, { orgId: envelope.orgId, envelopeId: envelope.id, recipientId: r.id, toEmail: email, toName: to.name.trim(), type: "sign_request" });
  });
  await dispatch([id]);
}

// ───────────── Signer actions ─────────────

export async function resolveSigningToken(token: string) {
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) return { error: "invalid" as const };
  const row = await prisma.signingToken.findUnique({
    where: { tokenHash: hashToken(token) },
    include: { recipient: { include: { envelope: { include: { documents: true, org: true, createdBy: { select: { name: true, email: true } } } } } } },
  });
  if (!row || !["sign", "embed", "in_person"].includes(row.purpose)) return { error: "invalid" as const };
  const recipient = row.recipient;
  const envelope = recipient.envelope;
  if (envelope.status === "VOIDED") return { error: "voided" as const, envelope };
  if (envelope.status === "EXPIRED" || (envelope.expiresAt && envelope.expiresAt < new Date())) return { error: "expired" as const, envelope };
  if (recipient.status === "COMPLETED") return { error: "completed" as const, envelope, recipient };
  if (envelope.status === "DECLINED") return { error: "declined" as const, envelope };
  if (envelope.status === "COMPLETED") return { error: "completed" as const, envelope, recipient };
  if (row.revokedAt) return { error: "revoked" as const, envelope };
  if (row.expiresAt < new Date()) return { error: "link_expired" as const, envelope };
  return { recipient, envelope, tokenRow: row };
}

export async function markViewed(recipient: Recipient, envelope: Envelope, reqCtx: AuditContext) {
  if (recipient.viewedAt) return;
  const res = await prisma.recipient.updateMany({ where: { id: recipient.id, viewedAt: null }, data: { viewedAt: new Date(), status: recipient.status === "SENT" ? "VIEWED" : recipient.status } });
  if (res.count === 0) return;
  await appendAudit(envelope.id, "recipient.viewed", recipientActor(recipient), reqCtx, {});
  const before = envelope.status;
  const after = await refreshStatus(envelope.id);
  if (before !== after && after === "VIEWED") await emitWebhook(envelope.orgId, "envelope.viewed", { envelopeId: envelope.id, recipient: recipient.email });
}

export interface SubmitFieldValue {
  fieldId: string;
  value: string;
}

/** Applies a signer's field values, marks them complete, advances routing, and triggers completion. */
export async function submitSigning(
  recipient: Recipient,
  envelope: Envelope,
  values: SubmitFieldValue[],
  meta: { timezone?: string | null; meaning?: "AUTHORED" | "REVIEWED" | "APPROVED" | null; authMethod: string },
  reqCtx: AuditContext,
) {
  const fields = await prisma.field.findMany({ where: { recipientId: recipient.id } });
  const byId = new Map(fields.map((f) => [f.id, f]));
  const now = new Date();
  const updates: { id: string; value: string }[] = [];
  for (const v of values) {
    const f = byId.get(v.fieldId);
    if (!f) throw badRequest("A value was submitted for a field that is not yours.");
    let value = v.value;
    switch (f.type) {
      case "SIGNATURE":
      case "INITIALS":
        if (!/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(value) || value.length > 700_000) throw badRequest("Invalid signature image");
        break;
      case "CHECKBOX":
        value = value === "true" ? "true" : "false";
        break;
      case "DROPDOWN":
        if (value && !f.options.includes(value)) throw badRequest("Invalid dropdown choice");
        break;
      case "DATE_SIGNED":
        value = ""; // server computes
        break;
      case "EMAIL":
        if (value && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) throw badRequest("Invalid email in an email field");
        value = value.slice(0, 254);
        break;
      default:
        value = value.slice(0, 1000);
    }
    updates.push({ id: f.id, value });
  }
  const tz = meta.timezone && isValidTz(meta.timezone) ? meta.timezone : "UTC";
  const dateText = formatSignedDate(now, tz);
  for (const f of fields) {
    if (f.type === "DATE_SIGNED") {
      const i = updates.findIndex((u) => u.id === f.id);
      if (i >= 0) updates[i].value = dateText;
      else updates.push({ id: f.id, value: dateText });
    }
  }
  const valueOf = (id: string) => updates.find((u) => u.id === id)?.value;
  for (const f of fields) {
    const v = valueOf(f.id);
    const filled = f.type === "CHECKBOX" ? v === "true" : Boolean(v && v.length);
    if (f.required && !filled) throw badRequest(`Please complete all required fields (${f.label || f.type.toLowerCase().replace("_", " ")}).`);
  }

  const role = recipient.role;
  const outcome = await prisma.$transaction(async (tx) => {
    const res = await tx.recipient.updateMany({
      where: { id: recipient.id, status: { in: ["SENT", "VIEWED"] } },
      data: {
        status: "COMPLETED",
        completedAt: now,
        signIp: reqCtx.ip ?? null,
        signUserAgent: reqCtx.userAgent ?? null,
        signTimezone: tz,
        signatureMeaning: meta.meaning ?? null,
        authMethod: meta.authMethod,
      },
    });
    if (res.count === 0) throw conflict("This document was already submitted.", "already_submitted");
    for (const u of updates) await tx.field.update({ where: { id: u.id }, data: { value: u.value, filledAt: now } });
    await revokeTokens([recipient.id], tx);
    await appendAudit(envelope.id, role === "APPROVER" ? "recipient.approved" : "recipient.signed", recipientActor(recipient), reqCtx, {
      fields: updates.length,
      timezone: tz,
      authMethod: meta.authMethod,
      meaning: meta.meaning ?? null,
      fieldDigest: sha256Hex(JSON.stringify(updates.map((u) => [u.id, sha256Hex(u.value)]))),
    }, tx);
    await refreshStatus(envelope.id, tx);
    const ids: string[] = [];
    const e = await tx.envelope.findUniqueOrThrow({ where: { id: envelope.id }, include: { recipients: true, createdBy: { select: { email: true, name: true } } } });
    // Optional per-envelope notice to the sender (not for "sign it myself").
    if (e.notifyOnSign && !(e.selfSign && recipient.userId === e.createdById) && e.createdBy.email !== recipient.email) {
      ids.push(await queueEmail(tx, {
        orgId: e.orgId,
        envelopeId: e.id,
        toEmail: e.createdBy.email,
        toName: e.createdBy.name,
        type: "sender_update",
        payload: { line: `${recipient.name} ${role === "APPROVER" ? "approved" : "signed"}`, detail: `${recipient.name} (${recipient.email}) ${role === "APPROVER" ? "approved" : "signed"} at ${now.toISOString().replace("T", " ").slice(0, 19)} UTC.` },
      }));
    }
    const complete = allActorsComplete(e.recipients.map(toRouting));
    if (!complete) ids.push(...(await advanceRouting(envelope.id, tx)).deliveryIds);
    return { ids, complete };
  });
  await dispatch(outcome.ids);
  await emitWebhook(envelope.orgId, "envelope.signed", { envelopeId: envelope.id, recipient: recipient.email, role });
  // Completion is idempotent; if this enqueue is lost, the outbox sweeper re-triggers it.
  if (outcome.complete) await enqueueCompletion(envelope.id).catch((err) => console.error("[xeal] completion enqueue failed; sweeper will retry", err));
  return { completed: outcome.complete };
}

export async function declineSigning(recipient: Recipient, envelope: Envelope, reason: string, reqCtx: AuditContext) {
  const ids = await prisma.$transaction(async (tx) => {
    const res = await tx.recipient.updateMany({
      where: { id: recipient.id, status: { in: ["SENT", "VIEWED"] } },
      data: { status: "DECLINED", declinedAt: new Date(), declineReason: reason },
    });
    if (res.count === 0) throw conflict("You can no longer decline this document.");
    const all = await tx.recipient.findMany({ where: { envelopeId: envelope.id }, select: { id: true } });
    await revokeTokens(all.map((r) => r.id), tx);
    await appendAudit(envelope.id, "recipient.declined", recipientActor(recipient), reqCtx, { reason }, tx);
    await tx.envelope.update({ where: { id: envelope.id }, data: { status: "DECLINED", declinedAt: new Date() } });
    await appendAudit(envelope.id, "envelope.declined", systemActor, {}, { by: recipient.email }, tx);
    const e = await tx.envelope.findUniqueOrThrow({ where: { id: envelope.id }, include: { recipients: true, createdBy: { select: { email: true, name: true } } } });
    const who = `${recipient.name} (${recipient.email})`;
    const out = [await queueEmail(tx, { orgId: e.orgId, envelopeId: e.id, toEmail: e.createdBy.email, toName: e.createdBy.name, type: "declined", payload: { who, reason, toSender: true } })];
    // Everyone else who was already notified hears that the envelope will not complete (without the reason).
    for (const r of e.recipients.filter((x) => x.sentAt && x.id !== recipient.id && x.email !== e.createdBy.email)) {
      out.push(await queueEmail(tx, { orgId: e.orgId, envelopeId: e.id, recipientId: r.id, toEmail: r.email, toName: r.name, type: "declined", payload: { who: recipient.name, toSender: false } }));
    }
    return out;
  });
  await dispatch(ids);
  await emitWebhook(envelope.orgId, "envelope.declined", { envelopeId: envelope.id, recipient: recipient.email, reason });
}

// ───────────── Jobs: expiry & reminders ─────────────

export async function expireDueEnvelopes() {
  const due = await prisma.envelope.findMany({
    where: { expiresAt: { lt: new Date() }, status: { in: ["SENT", "VIEWED", "PARTIALLY_SIGNED"] } },
    select: { id: true, orgId: true },
    take: 500,
  });
  for (const e of due) {
    const ids = await prisma.$transaction(async (tx) => {
      const res = await tx.envelope.updateMany({ where: { id: e.id, status: { in: ["SENT", "VIEWED", "PARTIALLY_SIGNED"] } }, data: { status: "EXPIRED", expiredAt: new Date() } });
      if (res.count === 0) return [] as string[];
      const full = await tx.envelope.findUniqueOrThrow({ where: { id: e.id }, include: { recipients: true, createdBy: { select: { email: true, name: true } } } });
      await revokeTokens(full.recipients.map((r) => r.id), tx);
      await appendAudit(e.id, "envelope.expired", systemActor, {}, {}, tx);
      const out = [await queueEmail(tx, { orgId: e.orgId, envelopeId: e.id, toEmail: full.createdBy.email, toName: full.createdBy.name, type: "expired", payload: { toSender: true } })];
      for (const r of full.recipients.filter((x) => x.sentAt && x.role !== "CC" && x.status !== "COMPLETED" && x.email !== full.createdBy.email)) {
        out.push(await queueEmail(tx, { orgId: e.orgId, envelopeId: e.id, recipientId: r.id, toEmail: r.email, toName: r.name, type: "expired", payload: { toSender: false } }));
      }
      return out;
    });
    await dispatch(ids);
    if (ids.length) await emitWebhook(e.orgId, "envelope.expired", { envelopeId: e.id });
  }
  return due.length;
}

export async function sendDueReminders() {
  const envelopes = await prisma.envelope.findMany({
    where: { reminderEveryDays: { gt: 0 }, status: { in: ["SENT", "VIEWED", "PARTIALLY_SIGNED"] } },
    include: { recipients: { where: { status: { in: ["SENT", "VIEWED"] }, role: { not: "CC" } } } },
    take: 1000,
  });
  let sent = 0;
  const now = Date.now();
  for (const e of envelopes) {
    const every = e.reminderEveryDays! * 86400_000;
    for (const r of e.recipients) {
      const last = (r.lastRemindedAt ?? r.sentAt ?? e.sentAt)?.getTime() ?? now;
      if (now - last < every || r.reminderCount >= 10) continue;
      // Claim atomically so concurrent workers never double-send; the email row is written in the same tx.
      const id = await prisma.$transaction(async (tx) => {
        const claimed = await tx.recipient.updateMany({
          where: { id: r.id, lastRemindedAt: r.lastRemindedAt },
          data: { lastRemindedAt: new Date(), reminderCount: { increment: 1 } },
        });
        if (claimed.count === 0) return null;
        const deliveryId = await queueEmail(tx, { orgId: e.orgId, envelopeId: e.id, recipientId: r.id, toEmail: r.email, toName: r.name, type: "reminder" });
        await appendAudit(e.id, "recipient.reminded", systemActor, {}, { recipientId: r.id, email: r.email, automatic: true, deliveryId, state: "queued" }, tx);
        return deliveryId;
      });
      if (!id) continue;
      await dispatch([id]);
      sent++;
    }
  }
  return sent;
}

// ───────────── helpers ─────────────

export function isValidTz(tz: string) {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function formatSignedDate(d: Date, tz: string) {
  return new Intl.DateTimeFormat("en-US", { timeZone: tz, year: "numeric", month: "short", day: "2-digit" }).format(d);
}
