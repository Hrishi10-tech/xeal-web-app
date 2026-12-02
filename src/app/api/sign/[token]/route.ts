import { z } from "zod";
import { route, json, parseParams, requestContext, HttpError } from "@/lib/http";
import { loadSignerContext, writeSignerSession } from "@/lib/signer";
import { prisma } from "@/lib/db";
import { canRecipientAct } from "@/lib/routing";
import { markViewed, recipientActor } from "@/lib/envelopes/service";
import { appendAudit } from "@/lib/audit";
import { brandingForOrg } from "@/lib/branding";
import { storage } from "@/lib/storage";
import { getSession } from "@/lib/rbac";
import { resolveDownloadToken } from "@/lib/download";
import { hashToken } from "@/lib/crypto";

/** Minimal, non-sensitive context for end-state screens (title, whether this signer already signed). */
async function peekToken(token: string) {
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) return null;
  const row = await prisma.signingToken.findUnique({
    where: { tokenHash: hashToken(token) },
    select: { recipient: { select: { status: true, envelope: { select: { title: true, createdBy: { select: { name: true } } } } } } },
  });
  if (!row) return null;
  return { title: row.recipient.envelope.title, signedByMe: row.recipient.status === "COMPLETED", senderName: row.recipient.envelope.createdBy.name };
}
import { smsEnabled } from "@/lib/providers/sms";

type Ctx = { params: Promise<{ token: string }> };
const tokenSchema = z.object({ token: z.string().min(20).max(100) });

/**
 * Signer state machine: access_code → verify (email OTP or account) → consent → waiting | sign.
 * Returns only what the current step needs.
 */
export const GET = route<Ctx>(async (req, { params: p }) => {
  const { token } = parseParams(await p, tokenSchema);
  let c;
  try {
    c = await loadSignerContext(token);
  } catch (err) {
    if (err instanceof HttpError) {
      // End states. When the signed copy is ready for this signer, say so (the link doubles as a download link).
      const dl = await resolveDownloadToken(token);
      const peek = await peekToken(token);
      return json(
        {
          step: "error",
          code: err.code,
          message: err.message,
          download: Boolean(dl),
          title: peek?.title ?? null,
          signedByMe: peek?.signedByMe ?? false,
          senderName: peek?.senderName ?? null,
        },
        { status: 200 },
      );
    }
    throw err;
  }
  const { recipient, envelope } = c;
  let session = c.session;
  if ((c.embedded || c.inPerson) && !recipient.otpVerifiedAt) {
    // Record the identity assertion (API caller or in-person host) once.
    const already = await prisma.auditEvent.findFirst({ where: { envelopeId: envelope.id, type: "recipient.otp_passed", actorId: recipient.id } });
    if (!already) await appendAudit(envelope.id, "recipient.otp_passed", recipientActor(recipient), requestContext(req), { method: c.embedded ? "api_identity_assertion" : "in_person_host_verified" });
  }
  const brand = await brandingForOrg(envelope.orgId);
  const base = {
    envelope: { id: envelope.id, title: envelope.title, message: envelope.message, part11: envelope.part11, expiresAt: envelope.expiresAt },
    sender: { name: envelope.createdBy.name, email: envelope.createdBy.email },
    brand: { senderName: brand.senderName, logoUrl: brand.logoUrl },
    recipient: { name: recipient.name, email: maskEmail(recipient.email), role: recipient.role },
  };

  // "Sign it myself": the sender's own logged-in session proves identity.
  if (recipient.userId && !session?.v) {
    const auth = await getSession(req.headers);
    if (auth?.user.id === recipient.userId) {
      await writeSignerSession(recipient.id, { ac: 1, v: 1, m: "account" });
      session = { r: recipient.id, ac: 1, v: 1, m: "account", exp: 0 };
      await appendAudit(envelope.id, "recipient.otp_passed", recipientActor(recipient), requestContext(req), { method: "account_session" });
    }
  }

  if (recipient.accessCodeHash && !session?.ac) return json({ ...base, step: "access_code" });
  if (!session?.v)
    return json({
      ...base,
      step: "verify",
      otpSent: Boolean(recipient.otpHash && recipient.otpExpiresAt && recipient.otpExpiresAt > new Date()),
      phone: recipient.phone && smsEnabled() ? recipient.phone.replace(/\d(?=\d{4})/g, "•") : null,
    });
  if (!recipient.consentedAt) return json({ ...base, step: "consent" });

  const all = await prisma.recipient.findMany({ where: { envelopeId: envelope.id } });
  if (!canRecipientAct(envelope.routing, all, recipient.id)) {
    return json({ ...base, step: "waiting" });
  }
  await markViewed(recipient, envelope, requestContext(req));

  const doc = envelope.documents[0];
  const fields = await prisma.field.findMany({ where: { envelopeId: envelope.id }, orderBy: [{ page: "asc" }, { y: "asc" }, { x: "asc" }] });
  const done = new Set(all.filter((r) => r.status === "COMPLETED").map((r) => r.id));
  return json({
    ...base,
    step: "sign",
    recipient: { ...base.recipient, email: recipient.email, name: recipient.name },
    document: {
      url: await storage().signedUrl(doc.storageKey, { ttlSeconds: 1800, contentType: "application/pdf" }),
      pages: doc.pages,
      pageCount: doc.pageCount,
      name: doc.name,
    },
    fields: fields
      .filter((f) => f.recipientId === recipient.id)
      .map((f) => ({ id: f.id, type: f.type, page: f.page, x: f.x, y: f.y, w: f.w, h: f.h, required: f.required, label: f.label, options: f.options })),
    // Values already applied by earlier signers, shown read-only.
    completedFields: fields
      .filter((f) => done.has(f.recipientId) && f.value)
      .map((f) => ({ id: f.id, type: f.type, page: f.page, x: f.x, y: f.y, w: f.w, h: f.h, value: f.value })),
    authMethod: session.m ?? "otp",
    embedded: c.embedded,
    needsReauth: envelope.part11 && !(session.ra && Date.now() / 1000 - session.ra < 600),
  });
});

function maskEmail(email: string) {
  const [u, d] = email.split("@");
  if (!d) return email;
  return `${u.slice(0, 2)}${"•".repeat(Math.max(1, u.length - 2))}@${d}`;
}
