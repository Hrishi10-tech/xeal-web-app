import { prisma } from "@/lib/db";
import { env, appUrl } from "@/lib/env";
import { sendMail, sanitizeSmtpError, wordmarkPng, type MailAttachment } from "@/lib/mail";
import * as T from "@/lib/mail/templates";
import { brandingForOrg } from "@/lib/branding";
import { storage } from "@/lib/storage";
import { appendAudit } from "@/lib/audit";
import { safeFilename } from "@/lib/utils-server";
import { hashToken, randomToken } from "@/lib/crypto";
import { enqueueDelivery, enqueueCompletion } from "@/lib/jobs/boss";
import { mintSigningTokenIfActive, mintDownloadToken } from "@/lib/envelopes/tokens";
import { allActorsComplete } from "@/lib/routing";
import { afterFailure, isSweepable, SYNCHRONOUS_TYPES, type EmailType } from "@/lib/email/policy";
import type { EmailDelivery, Prisma } from "@/generated/prisma/client";

type Tx = Prisma.TransactionClient;
const LEASE_MS = 2 * 60_000;
const SYSTEM = { type: "system" as const, name: "Xeal" };

export interface QueueInput {
  orgId?: string | null;
  envelopeId?: string | null;
  recipientId?: string | null;
  toEmail: string;
  toName?: string | null;
  type: EmailType;
  /** Template parameters only. Never put links, tokens or codes here. */
  payload?: Record<string, unknown>;
}

/**
 * Outbox write. Call inside the same transaction as the state change the email announces, then call
 * `dispatch()` with the returned ids after the transaction commits.
 */
export async function queueEmail(tx: Tx | typeof prisma, input: QueueInput): Promise<string> {
  const row = await tx.emailDelivery.create({
    data: {
      orgId: input.orgId ?? null,
      envelopeId: input.envelopeId ?? null,
      recipientId: input.recipientId ?? null,
      toEmail: input.toEmail.toLowerCase(),
      toName: input.toName ?? null,
      type: input.type,
      payload: (input.payload ?? {}) as Prisma.InputJsonValue,
    },
  });
  return row.id;
}

/** Hands committed deliveries to the queue. Never throws: the sweeper picks up anything not enqueued. */
export async function dispatch(ids: (string | null | undefined)[]) {
  for (const id of ids) {
    if (!id) continue;
    try {
      await enqueueDelivery(id);
    } catch (err) {
      console.error("[xeal] could not enqueue email delivery; the sweeper will retry", id, err);
    }
  }
}

// ───────────── rendering ─────────────

interface RenderedMail {
  subject: string;
  html: string;
  text: string;
  attachments?: MailAttachment[];
  replyTo?: string;
}
type RenderResult = RenderedMail | { cancel: string };

async function brand(orgId: string | null) {
  const b = orgId ? await brandingForOrg(orgId) : { senderName: "Xeal", logo: await wordmarkPng(), logoContentType: "image/png", custom: false };
  return {
    b: { senderName: b.senderName, logoCid: "xeal-logo" } satisfies T.Branding,
    inline: [{ filename: b.logoContentType === "image/jpeg" ? "logo.jpg" : "logo.png", content: b.logo, cid: "xeal-logo", contentType: b.logoContentType }],
    fromName: b.senderName && b.senderName !== "Xeal" ? `${b.senderName} via Xeal` : "Xeal",
  };
}

const IN_FLIGHT = ["SENT", "VIEWED", "PARTIALLY_SIGNED"];

async function render(d: EmailDelivery, b: T.Branding): Promise<RenderResult> {
  const p = (d.payload ?? {}) as Record<string, string | boolean | number | null>;
  const loadEnvelope = () =>
    d.envelopeId ? prisma.envelope.findUnique({ where: { id: d.envelopeId }, include: { createdBy: true, recipients: true } }) : Promise.resolve(null);
  switch (d.type as EmailType) {
    case "sign_request":
    case "reminder": {
      const e = await loadEnvelope();
      const r = e?.recipients.find((x) => x.id === d.recipientId);
      if (!e || !r) return { cancel: "Envelope or recipient no longer exists" };
      if (!IN_FLIGHT.includes(e.status)) return { cancel: `Envelope is ${e.status.toLowerCase()}` };
      if (!["SENT", "VIEWED"].includes(r.status)) return { cancel: `Recipient is ${r.status.toLowerCase()}` };
      if (r.email !== d.toEmail) return { cancel: "Recipient was reassigned" };
      const link = await mintSigningTokenIfActive(r.id);
      if (!link) return { cancel: "Envelope is no longer in progress" };
      const m = T.signRequestEmail(b, {
        recipientName: r.name,
        senderName: e.createdBy.name,
        title: e.title,
        message: e.message,
        url: link.url,
        role: r.role === "APPROVER" ? "APPROVER" : "SIGNER",
        expiresAt: e.expiresAt,
        reminder: d.type === "reminder",
      });
      return { ...m, replyTo: e.createdBy.email };
    }
    case "cc_notice": {
      const e = await loadEnvelope();
      if (!e || e.status === "VOIDED") return { cancel: "Envelope voided" };
      return T.ccEmail(b, { name: d.toName ?? d.toEmail, senderName: e.createdBy.name, title: e.title });
    }
    case "completed": {
      const e = await loadEnvelope();
      if (!e?.sealedKey) throw new Error("Sealed PDF not ready");
      const pdf = await storage().get(e.sealedKey);
      const limit = env().MAIL_MAX_ATTACHMENT_MB * 1024 * 1024;
      const isSender = !d.recipientId;
      const attach = pdf.length <= limit;
      const downloadUrl = !attach && d.recipientId ? (await mintDownloadToken(d.recipientId)).url : undefined;
      const m = T.completedEmail(b, {
        name: d.toName ?? d.toEmail,
        title: e.title,
        appUrl: isSender ? appUrl(`/envelopes/${e.id}`) : undefined,
        downloadUrl,
        attached: attach,
        sizeMb: pdf.length / 1048576,
      });
      return { ...m, attachments: attach ? [{ filename: `${safeFilename(e.title)} (signed).pdf`, content: pdf, contentType: "application/pdf" }] : undefined };
    }
    case "declined": {
      const e = await loadEnvelope();
      if (!e) return { cancel: "Envelope missing" };
      const toSender = Boolean(p.toSender);
      return T.declinedEmail(b, { name: d.toName ?? d.toEmail, title: e.title, who: String(p.who ?? "A recipient"), reason: String(p.reason ?? ""), toSender, url: toSender ? appUrl(`/envelopes/${e.id}`) : undefined });
    }
    case "voided": {
      const e = await loadEnvelope();
      if (!e) return { cancel: "Envelope missing" };
      return T.voidedEmail(b, { name: d.toName ?? d.toEmail, title: e.title, reason: String(p.reason ?? e.voidReason ?? "") });
    }
    case "expired": {
      const e = await loadEnvelope();
      if (!e) return { cancel: "Envelope missing" };
      const toSender = Boolean(p.toSender);
      return T.expiredEmail(b, { name: d.toName ?? d.toEmail, title: e.title, toSender, url: toSender ? appUrl(`/envelopes/${e.id}`) : undefined });
    }
    case "sender_update": {
      const e = await loadEnvelope();
      if (!e) return { cancel: "Envelope missing" };
      return T.senderUpdateEmail(b, { name: d.toName ?? d.toEmail, title: e.title, line: String(p.line ?? "Update"), detail: p.detail ? String(p.detail) : undefined, url: appUrl(`/envelopes/${e.id}`) });
    }
    case "invite": {
      const inv = p.invitationId ? await prisma.invitation.findUnique({ where: { id: String(p.invitationId) }, include: { org: true } }) : null;
      if (!inv || inv.acceptedAt || inv.revokedAt || inv.expiresAt < new Date()) return { cancel: "Invitation no longer valid" };
      // A fresh token per send: the newest invitation email is the one that works.
      const token = randomToken(32);
      await prisma.invitation.update({ where: { id: inv.id }, data: { tokenHash: hashToken(token, "invite") } });
      return T.inviteEmail(b, { orgName: inv.org.name, inviter: String(p.inviter ?? "A teammate"), url: appUrl(`/invite/${token}`), expiresAt: inv.expiresAt });
    }
    case "test":
      return T.testEmail(b, { requestedBy: String(p.requestedBy ?? "an admin") });
    default:
      return { cancel: `Email type ${d.type} is sent synchronously` };
  }
}

// ───────────── sending ─────────────

async function claim(id: string) {
  const now = new Date();
  const res = await prisma.emailDelivery.updateMany({
    where: { id, status: "QUEUED", OR: [{ lockedUntil: null }, { lockedUntil: { lte: now } }] },
    data: { lockedUntil: new Date(now.getTime() + LEASE_MS), attempts: { increment: 1 } },
  });
  if (res.count === 0) return null;
  return prisma.emailDelivery.findUniqueOrThrow({ where: { id } });
}

async function markSent(d: EmailDelivery, messageId: string) {
  await prisma.emailDelivery.update({ where: { id: d.id }, data: { status: "SENT", sentAt: new Date(), messageId, lockedUntil: null, lastError: null, nextAttemptAt: null } });
  if (d.envelopeId) {
    await appendAudit(d.envelopeId, "email.sent", SYSTEM, {}, { deliveryId: d.id, type: d.type, to: d.toEmail, recipientId: d.recipientId, messageId });
  }
}

async function markFailed(d: EmailDelivery, error: string, notify: boolean) {
  await prisma.emailDelivery.update({ where: { id: d.id }, data: { status: "FAILED", failedAt: new Date(), lastError: error, lockedUntil: null, nextAttemptAt: null } });
  if (d.envelopeId) {
    await appendAudit(d.envelopeId, "email.failed", SYSTEM, {}, { deliveryId: d.id, type: d.type, to: d.toEmail, recipientId: d.recipientId, attempts: d.attempts, error });
  }
  if (notify) await notifySenderOfFailure(d, error);
}

const TYPE_LABEL: Record<string, string> = {
  sign_request: "signing request",
  reminder: "reminder",
  cc_notice: "copy notice",
  completed: "completed document",
  declined: "decline notice",
  voided: "void notice",
  expired: "expiry notice",
  invite: "invitation",
};

async function notifySenderOfFailure(d: EmailDelivery, error: string) {
  if (!d.envelopeId || d.type === "sender_update") return;
  const e = await prisma.envelope.findUnique({ where: { id: d.envelopeId }, include: { createdBy: true } });
  if (!e || e.createdBy.email === d.toEmail) return; // the sender's own address is what failed
  const id = await queueEmail(prisma, {
    orgId: e.orgId,
    envelopeId: e.id,
    toEmail: e.createdBy.email,
    toName: e.createdBy.name,
    type: "sender_update",
    payload: { line: `We could not email ${d.toName ?? d.toEmail}`, detail: `The ${TYPE_LABEL[d.type] ?? d.type} to ${d.toEmail} failed after ${d.attempts} attempts (${error}). Open the envelope to retry.` },
  });
  await dispatch([id]);
}

/**
 * Worker entry point for one delivery. Idempotent: SENT, FAILED and CANCELLED deliveries are never sent,
 * and a lease prevents two workers from sending the same row.
 */
export async function processDelivery(id: string): Promise<"sent" | "skipped" | "cancelled" | "retry" | "failed"> {
  const d = await claim(id);
  if (!d) return "skipped";
  if (SYNCHRONOUS_TYPES.has(d.type as EmailType)) {
    await prisma.emailDelivery.update({ where: { id }, data: { status: "CANCELLED", lockedUntil: null, lastError: "Synchronous email cannot be resent by the worker" } });
    return "cancelled";
  }
  const { b, inline, fromName } = await brand(d.orgId);
  try {
    const r = await render(d, b);
    if ("cancel" in r) {
      await prisma.emailDelivery.update({ where: { id }, data: { status: "CANCELLED", lockedUntil: null, lastError: r.cancel } });
      return "cancelled";
    }
    const info = await sendMail({ to: d.toName ? `"${d.toName.replace(/"/g, "")}" <${d.toEmail}>` : d.toEmail, ...r, inline, fromName });
    await markSent(d, info.messageId);
    return "sent";
  } catch (err) {
    const error = sanitizeSmtpError(err);
    const outcome = afterFailure(d.attempts, env().EMAIL_MAX_ATTEMPTS, env().EMAIL_RETRY_BASE_SECONDS);
    if (outcome.kind === "failed") {
      await markFailed(d, error, true);
      return "failed";
    }
    const next = new Date(Date.now() + outcome.delaySeconds * 1000);
    await prisma.emailDelivery.update({ where: { id }, data: { lastError: error, nextAttemptAt: next, lockedUntil: null } });
    await enqueueDelivery(id, d.attempts, outcome.delaySeconds).catch(() => undefined);
    return "retry";
  }
}

/**
 * Sends an email whose content carries a secret we never persist (OTP codes, auth links): logged in the
 * outbox, sent inside the request, no worker retries. Throws EmailSendError on failure.
 */
export class EmailSendError extends Error {}

export async function sendNow(input: QueueInput, content: { subject: string; html: string; text: string }) {
  const id = await queueEmail(prisma, input);
  const d = (await claim(id))!;
  const { inline, fromName } = await brand(d.orgId);
  try {
    const info = await sendMail({ to: d.toEmail, ...content, inline, fromName });
    await markSent(d, info.messageId);
    return { deliveryId: id };
  } catch (err) {
    // The person is waiting on screen and can try again; no sender notification for these.
    await markFailed(d, sanitizeSmtpError(err), false);
    throw new EmailSendError("We could not send the email");
  }
}

/**
 * Manual retry. The reset is one conditional UPDATE mirroring `canRetry`: FAILED rows, or QUEUED rows whose lease
 * is absent or expired. A row a worker is sending right now (live lease) is left alone, so a retry can never
 * cause a second send. Returns false when nothing was reset.
 */
export async function retryDelivery(id: string, now = new Date()) {
  const res = await prisma.emailDelivery.updateMany({
    where: {
      id,
      NOT: { type: { in: [...SYNCHRONOUS_TYPES] } },
      OR: [{ status: "FAILED" }, { status: "QUEUED", OR: [{ lockedUntil: null }, { lockedUntil: { lte: now } }] }],
    },
    data: { status: "QUEUED", attempts: 0, failedAt: null, nextAttemptAt: null, lockedUntil: null, queuedAt: new Date() },
  });
  if (res.count) await dispatch([id]);
  return res.count > 0;
}

/**
 * Cron (every 2 minutes): re-enqueue QUEUED deliveries that are overdue by more than 2 minutes, and
 * kick completion for envelopes whose actors are all done but which are not COMPLETED yet.
 */
export async function sweepOutbox(now = new Date()) {
  const rows = await prisma.emailDelivery.findMany({
    where: { status: "QUEUED", OR: [{ lockedUntil: null }, { lockedUntil: { lte: now } }] },
    orderBy: { queuedAt: "asc" },
    take: 500,
  });
  let requeued = 0;
  for (const d of rows) {
    if (!isSweepable(d, now)) continue;
    await enqueueDelivery(d.id, d.attempts).catch(() => undefined);
    requeued++;
  }
  const stuck = await prisma.envelope.findMany({
    where: { status: { in: ["SENT", "VIEWED", "PARTIALLY_SIGNED"] }, sealedKey: null, updatedAt: { lt: new Date(now.getTime() - 120_000) } },
    include: { recipients: { select: { id: true, role: true, routingOrder: true, status: true } } },
    take: 200,
  });
  let completions = 0;
  for (const e of stuck) {
    if (!allActorsComplete(e.recipients)) continue;
    await enqueueCompletion(e.id).catch(() => undefined);
    completions++;
  }
  return { requeued, completions };
}
