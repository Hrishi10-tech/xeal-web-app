import { z } from "zod";
import { route, json, parseParams, requestContext, enforceRateLimit, clientIp, HttpError } from "@/lib/http";
import { loadSignerContext } from "@/lib/signer";
import { hashSecret, numericOtp } from "@/lib/crypto";
import { prisma } from "@/lib/db";
import { appendAudit } from "@/lib/audit";
import { recipientActor } from "@/lib/envelopes/service";
import { sendNow, EmailSendError } from "@/lib/email/outbox";
import { otpEmail } from "@/lib/mail/templates";
import { brandingForOrg } from "@/lib/branding";
import { smsProvider, otpSms } from "@/lib/providers/sms";
import { parseJson } from "@/lib/http";

type Ctx = { params: Promise<{ token: string }> };

/** Emails a 6-digit one-time code. Also used for Part 11 re-authentication at signing. */
export const POST = route<Ctx>(async (req, { params: p }) => {
  const { token } = parseParams(await p, z.object({ token: z.string().min(20).max(100) }));
  const c = await loadSignerContext(token);
  if (c.recipient.accessCodeHash && !c.session?.ac) throw new HttpError(401, "Enter the access code first.", "access_code_required");
  const { channel } = await parseJson(req, z.object({ channel: z.enum(["email", "sms"]).default("email") })).catch(() => ({ channel: "email" as const }));
  if (channel === "sms" && !c.recipient.phone) throw new HttpError(400, "No phone number on file for you.", "no_phone");
  await enforceRateLimit(`otp-send:${c.recipient.id}`, 5, 900);
  await enforceRateLimit(`otp-send-ip:${clientIp(req)}`, 30, 3600);
  const code = numericOtp(6);
  await prisma.recipient.update({
    where: { id: c.recipient.id },
    data: { otpHash: hashSecret(code), otpExpiresAt: new Date(Date.now() + 10 * 60_000), otpAttempts: 0 },
  });
  if (channel === "sms") {
    try {
      await smsProvider().send({ to: c.recipient.phone!, ...otpSms(code, c.envelope.title) });
    } catch (err) {
      // Burn the unsent code so it cannot be guessed against, and point the signer to the email code.
      await prisma.recipient.update({ where: { id: c.recipient.id }, data: { otpHash: null, otpExpiresAt: null } });
      console.error(`[xeal] SMS code to ${c.recipient.phone!.replace(/\d(?=\d{4})/g, "•")} failed: ${(err as Error).message}`);
      throw new HttpError(503, "We could not text your code. Try the email code instead.", "sms_unavailable");
    }
    await appendAudit(c.envelope.id, "recipient.otp_sent", recipientActor(c.recipient), requestContext(req), { channel: "sms", to: c.recipient.phone!.replace(/\d(?=\d{4})/g, "•") });
    return json({ ok: true, channel });
  }
  const brand = await brandingForOrg(c.envelope.orgId);
  const m = otpEmail({ senderName: brand.senderName, logoCid: "xeal-logo" }, { recipientName: c.recipient.name, code, title: c.envelope.title });
  try {
    // Logged in the delivery outbox; sent in-request because the code is never persisted.
    await sendNow({ orgId: c.envelope.orgId, envelopeId: c.envelope.id, recipientId: c.recipient.id, toEmail: c.recipient.email, toName: c.recipient.name, type: "otp" }, m);
  } catch (err) {
    if (err instanceof EmailSendError) {
      // Burn the unsent code so it cannot be guessed against.
      await prisma.recipient.update({ where: { id: c.recipient.id }, data: { otpHash: null, otpExpiresAt: null } });
      throw new HttpError(503, "We could not send your code, try again.", "email_unavailable");
    }
    throw err;
  }
  await appendAudit(c.envelope.id, "recipient.otp_sent", recipientActor(c.recipient), requestContext(req), { channel: "email" });
  return json({ ok: true });
});
