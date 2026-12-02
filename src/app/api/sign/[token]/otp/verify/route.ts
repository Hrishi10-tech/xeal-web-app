import { z } from "zod";
import { route, json, parseParams, parseJson, requestContext, enforceRateLimit, HttpError } from "@/lib/http";
import { loadSignerContext, writeSignerSession } from "@/lib/signer";
import { verifySecret } from "@/lib/crypto";
import { prisma } from "@/lib/db";
import { appendAudit } from "@/lib/audit";
import { recipientActor } from "@/lib/envelopes/service";

type Ctx = { params: Promise<{ token: string }> };
const MAX_ATTEMPTS = 5;

/** Verifies the emailed code. purpose=reauth refreshes Part 11 re-authentication instead. */
export const POST = route<Ctx>(async (req, { params: p }) => {
  const { token } = parseParams(await p, z.object({ token: z.string().min(20).max(100) }));
  const c = await loadSignerContext(token);
  if (c.recipient.accessCodeHash && !c.session?.ac) throw new HttpError(401, "Enter the access code first.", "access_code_required");
  await enforceRateLimit(`otp-verify:${c.recipient.id}`, 15, 900);
  const { code, purpose, channel } = await parseJson(req, z.object({ code: z.string().trim().regex(/^\d{6}$/, "Enter the 6-digit code"), purpose: z.enum(["verify", "reauth"]).default("verify"), channel: z.enum(["email", "sms"]).default("email") }));
  const r = await prisma.recipient.findUniqueOrThrow({ where: { id: c.recipient.id } });
  if (!r.otpHash || !r.otpExpiresAt || r.otpExpiresAt < new Date()) throw new HttpError(400, "This code has expired. Request a new one.", "otp_expired");
  if (r.otpAttempts >= MAX_ATTEMPTS) throw new HttpError(429, "Too many attempts. Request a new code.", "otp_locked");
  if (!verifySecret(code, r.otpHash)) {
    await prisma.recipient.update({ where: { id: r.id }, data: { otpAttempts: { increment: 1 } } });
    await appendAudit(c.envelope.id, "recipient.otp_failed", recipientActor(r), requestContext(req), { attempt: r.otpAttempts + 1 });
    throw new HttpError(400, "That code is not correct.", "bad_otp");
  }
  // One-time: burn the code.
  await prisma.recipient.update({ where: { id: r.id }, data: { otpHash: null, otpExpiresAt: null, otpAttempts: 0, otpVerifiedAt: purpose === "verify" ? new Date() : r.otpVerifiedAt } });
  const now = Math.floor(Date.now() / 1000);
  if (purpose === "reauth") {
    if (!c.session?.v) throw new HttpError(401, "Verify your identity first.", "verification_required");
    await writeSignerSession(r.id, { ...c.session, ra: now });
    await appendAudit(c.envelope.id, "recipient.reauthenticated", recipientActor(r), requestContext(req), { method: channel === "sms" ? "sms_otp" : "email_otp" });
  } else {
    await writeSignerSession(r.id, { ...(c.session ?? {}), v: 1, m: channel === "sms" ? "sms" : "otp" });
    await appendAudit(c.envelope.id, "recipient.otp_passed", recipientActor(r), requestContext(req), { method: channel === "sms" ? "sms_otp" : "email_otp" });
  }
  return json({ ok: true });
});
