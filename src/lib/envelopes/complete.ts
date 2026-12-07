import { prisma } from "@/lib/db";
import { env, appUrl } from "@/lib/env";
import { storage } from "@/lib/storage";
import { sha256Hex } from "@/lib/crypto";
import { appendAudit, loadChain } from "@/lib/audit";
import { stampFields, type SignatureManifest } from "@/lib/pdf/stamp";
import { appendCertificate, fmtUtc } from "@/lib/pdf/certificate";
import { sealPdf, loadSealConfigFromEnv, readP12, certFingerprint } from "@/lib/pdf/seal";
import { queueEmail, dispatch } from "@/lib/email/outbox";
import { emitWebhook } from "@/lib/webhooks";
import { systemActor } from "@/lib/envelopes/service";
import { allActorsComplete } from "@/lib/routing";

export function authMethodFor(r: { userId: string | null; accessCodeHash: string | null; otpVerifiedAt: Date | null }) {
  const parts = [r.userId && !r.otpVerifiedAt ? "Xeal account session" : "Email one-time code"];
  if (r.accessCodeHash) parts.push("access code");
  return parts.join(" + ");
}

const MEANING_LABEL: Record<string, string> = { AUTHORED: "Authored", REVIEWED: "Reviewed", APPROVED: "Approved" };

/**
 * Builds the final PDF: flatten fields → append Certificate of Completion → PKCS#7 seal.
 * Idempotent: a completed envelope is left untouched.
 */
export async function completeEnvelope(envelopeId: string) {
  const e = await prisma.envelope.findUniqueOrThrow({
    where: { id: envelopeId },
    include: {
      documents: true,
      recipients: { orderBy: [{ routingOrder: "asc" }, { createdAt: "asc" }], include: { attachments: { select: { name: true, sha256: true } } } },
      fields: true,
      createdBy: true,
      org: true,
    },
  });
  if (e.status === "COMPLETED" && e.sealedKey) return { alreadyCompleted: true };
  if (["VOIDED", "DECLINED", "EXPIRED", "DRAFT", "AWAITING_APPROVAL"].includes(e.status)) return { skipped: e.status };
  if (!allActorsComplete(e.recipients)) return { skipped: "not_all_signed" };

  const doc = e.documents[0];
  const s = storage();
  const original = await s.get(doc.storageKey);
  if (sha256Hex(original) !== doc.sha256) throw new Error(`Original document hash mismatch for envelope ${e.id}`);

  // Part 11: printed name + date/time + meaning manifested on each signature
  const manifests = new Map<number, SignatureManifest>();
  const ordered = [...e.fields].sort((a, b) => a.page - b.page || a.y - b.y || a.x - b.x);
  if (e.part11) {
    ordered.forEach((f, i) => {
      if (f.type !== "SIGNATURE") return;
      const r = e.recipients.find((x) => x.id === f.recipientId)!;
      manifests.set(i, {
        printedName: r.name,
        signedAt: fmtUtc(r.completedAt),
        meaning: r.signatureMeaning ? MEANING_LABEL[r.signatureMeaning] : undefined,
      });
    });
  }
  const stamped = await stampFields(
    original,
    ordered.map((f) => ({ type: f.type, page: f.page, x: f.x, y: f.y, w: f.w, h: f.h, value: f.value })),
    manifests,
  );

  const completedAt = new Date();
  const chain = await loadChain(e.id);
  // "Emailed" on the certificate comes only from email.sent (SMTP accepted), never from queueing.
  const emailedAt = new Map<string, Date>();
  for (const c of chain) {
    const d = c.data as { recipientId?: string; type?: string };
    if (c.type === "email.sent" && d.recipientId && ["sign_request", "cc_notice"].includes(d.type ?? "") && !emailedAt.has(d.recipientId)) emailedAt.set(d.recipientId, c.createdAt);
  }
  const sigFor = (rid: string) => e.fields.find((f) => f.recipientId === rid && f.type === "SIGNATURE" && f.value)?.value ?? null;
  const withCert = await appendCertificate(stamped, {
    envelopeId: e.id,
    title: e.title,
    orgName: e.org.name,
    senderName: e.createdBy.name,
    senderEmail: e.createdBy.email,
    routing: e.routing,
    createdAt: e.createdAt,
    sentAt: e.sentAt,
    completedAt,
    documentName: doc.name,
    pageCount: doc.pageCount,
    documentSha256: doc.sha256,
    part11: e.part11,
    recipients: e.recipients.map((r) => ({
      name: r.name,
      email: r.email,
      role: r.role,
      status: r.status,
      routingOrder: r.routingOrder,
      ip: r.signIp,
      userAgent: r.signUserAgent,
      timezone: r.signTimezone,
      sentAt: emailedAt.get(r.id) ?? null,
      viewedAt: r.viewedAt,
      otpVerifiedAt: r.otpVerifiedAt,
      consentedAt: r.consentedAt,
      completedAt: r.completedAt,
      authMethod: r.authMethod ?? authMethodFor(r),
      meaning: r.signatureMeaning ? MEANING_LABEL[r.signatureMeaning] : null,
      signatureDataUrl: sigFor(r.id),
      attachments: r.attachments,
    })),
    events: chain.map((c) => ({
      seq: c.seq,
      type: c.type,
      createdAt: c.createdAt,
      actor: c.actorEmail ?? c.actorName ?? c.actorType,
      ip: c.ip,
      hash: c.hash,
    })),
    chainHead: chain.at(-1)?.hash ?? "",
    verifyUrl: appUrl("/verify"),
  });

  const cfg = loadSealConfigFromEnv(env());
  const sealed = await sealPdf(withCert, cfg, {
    reason: `Xeal Certificate of Completion for envelope ${e.id}`,
    location: env().APP_URL,
    contactInfo: e.createdBy.email,
    name: "Xeal",
  }, completedAt);
  const sha = sha256Hex(sealed);
  const key = `sealed/${e.orgId}/${e.id}-${sha.slice(0, 16)}.pdf`;
  if (!(await s.exists(key))) await s.put(key, sealed, { contentType: "application/pdf", immutable: true });
  const fp = certFingerprint(readP12(cfg.p12, cfg.passphrase).cert);

  const ids = await prisma.$transaction(async (tx) => {
    const res = await tx.envelope.updateMany({
      where: { id: e.id, sealedKey: null, status: { in: ["SENT", "VIEWED", "PARTIALLY_SIGNED"] } },
      data: { status: "COMPLETED", completedAt, sealedKey: key, sealedSha256: sha, sealedAt: completedAt, sealCertFingerprint: fp },
    });
    if (res.count === 0) return null;
    await appendAudit(e.id, "document.sealed", systemActor, {}, { sha256: sha, certificateFingerprint: fp, timestamped: Boolean(cfg.tsaUrl) }, tx);
    await appendAudit(e.id, "envelope.completed", systemActor, {}, { sealedSha256: sha }, tx);
    // One completed email per person (deduplicated by address; the sender's copy wins).
    const out: string[] = [];
    const seen = new Set<string>([e.createdBy.email]);
    out.push(await queueEmail(tx, { orgId: e.orgId, envelopeId: e.id, toEmail: e.createdBy.email, toName: e.createdBy.name, type: "completed" }));
    for (const r of e.recipients) {
      if (seen.has(r.email) || !(r.status === "COMPLETED" || r.role === "CC")) continue;
      seen.add(r.email);
      out.push(await queueEmail(tx, { orgId: e.orgId, envelopeId: e.id, recipientId: r.id, toEmail: r.email, toName: r.name, type: "completed" }));
    }
    return out;
  });
  if (!ids) return { raced: true };
  await dispatch(ids);
  await emitWebhook(e.orgId, "envelope.completed", { envelopeId: e.id, sealedSha256: sha });
  return { sealedSha256: sha, key };
}
