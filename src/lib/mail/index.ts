import nodemailer, { type Transporter } from "nodemailer";
import { SESv2Client, SendEmailCommand } from "@aws-sdk/client-sesv2";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { env } from "@/lib/env";

export interface MailAttachment {
  filename: string;
  content: Buffer;
  contentType?: string;
  cid?: string;
}

export interface MailMessage {
  to: string | string[];
  subject: string;
  html: string;
  text: string;
  fromName?: string;
  replyTo?: string;
  attachments?: MailAttachment[];
  /** Inline images referenced by cid in html */
  inline?: MailAttachment[];
}

const g = globalThis as unknown as { __xealSmtp?: Transporter; __xealSmtpStatus?: SmtpStatus };

export interface SmtpStatus {
  ok: boolean;
  checkedAt: Date;
  error?: string;
}

/**
 * The mail transport: Amazon SES's HTTPS API when MAIL_TRANSPORT=ses, otherwise pooled SMTP with explicit timeouts
 * so a hung server cannot wedge the worker.
 */
export function transport(): Transporter {
  if (g.__xealSmtp) return g.__xealSmtp;
  const e = env();
  if (e.MAIL_TRANSPORT === "ses") {
    const sesClient = new SESv2Client({
      region: e.SES_REGION || undefined,
      endpoint: e.SES_ENDPOINT || undefined,
      credentials:
        e.SES_ACCESS_KEY_ID && e.SES_SECRET_ACCESS_KEY ? { accessKeyId: e.SES_ACCESS_KEY_ID, secretAccessKey: e.SES_SECRET_ACCESS_KEY } : undefined,
      requestHandler: { connectionTimeout: 10_000, requestTimeout: 30_000 },
    });
    g.__xealSmtp = nodemailer.createTransport({ SES: { sesClient, SendEmailCommand } });
    return g.__xealSmtp;
  }
  g.__xealSmtp = nodemailer.createTransport({
    host: e.SMTP_HOST,
    port: e.SMTP_PORT,
    secure: e.SMTP_SECURE,
    auth: e.SMTP_USER ? { user: e.SMTP_USER, pass: e.SMTP_PASS } : undefined,
    pool: true,
    maxConnections: 5,
    maxMessages: 100,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 30_000,
  });
  return g.__xealSmtp;
}

/** Test hook: drop the pooled transport (e.g. after changing SMTP settings). */
export function resetTransport() {
  g.__xealSmtp?.close();
  g.__xealSmtp = undefined;
}

/** Checks the SMTP connection. Cached for `maxAgeMs`; pass 0 to force a fresh check. */
export async function verifySmtp(maxAgeMs = 60_000): Promise<SmtpStatus> {
  const cached = g.__xealSmtpStatus;
  if (cached && Date.now() - cached.checkedAt.getTime() < maxAgeMs) return cached;
  try {
    await transport().verify();
    g.__xealSmtpStatus = { ok: true, checkedAt: new Date() };
  } catch (err) {
    g.__xealSmtpStatus = { ok: false, checkedAt: new Date(), error: sanitizeSmtpError(err) };
  }
  return g.__xealSmtpStatus;
}

/** Short, credential-free description of an SMTP error, safe to store and show. */
export function sanitizeSmtpError(err: unknown): string {
  const e = err as { code?: string; responseCode?: number; response?: string; message?: string };
  const parts: string[] = [];
  if (e?.responseCode) parts.push(String(e.responseCode));
  if (e?.code) parts.push(e.code);
  const msg = (e?.response ?? e?.message ?? "Unknown error").replace(/[\r\n]+/g, " ");
  // Whole words only, so ordinary text such as SES's "not authorized" stays readable.
  parts.push(msg.replace(/\b(pass(word)?|auth)\b[^ ]*\s*\S+/gi, "$1 [redacted]").slice(0, 200));
  return parts.join(" · ");
}

let wordmarkCache: Buffer | null = null;
export async function wordmarkPng(): Promise<Buffer> {
  if (!wordmarkCache) {
    wordmarkCache = await readFile(path.join(process.cwd(), "public/brand/xeal-wordmark-trimmed.png"));
  }
  return wordmarkCache;
}

function fromAddress(fromName?: string) {
  const base = env().MAIL_FROM;
  if (!fromName) return base;
  const match = base.match(/<([^>]+)>/);
  const addr = match ? match[1] : base;
  return { name: fromName.replace(/[<>"]/g, ""), address: addr };
}

/** Sends one message. Resolves with the server-assigned message id once the SMTP server accepts it. */
export async function sendMail(msg: MailMessage): Promise<{ messageId: string; accepted: string[] }> {
  const attachments = [
    ...(msg.inline ?? []).map((a) => ({ filename: a.filename, content: a.content, contentType: a.contentType, cid: a.cid })),
    ...(msg.attachments ?? []).map((a) => ({ filename: a.filename, content: a.content, contentType: a.contentType })),
  ];
  const info = await transport().sendMail({
    from: fromAddress(msg.fromName),
    to: msg.to,
    replyTo: msg.replyTo,
    subject: msg.subject,
    html: msg.html,
    text: msg.text,
    attachments,
  });
  // SMTP reports accepted recipients. SES accepts the whole message or throws, and reports none, so a successful
  // SES send means every recipient was accepted.
  const recipients = Array.isArray(msg.to) ? msg.to : [msg.to];
  const accepted = (info.accepted ?? (env().MAIL_TRANSPORT === "ses" ? recipients : [])).map(String);
  if (accepted.length === 0) throw Object.assign(new Error(`SMTP server rejected all recipients: ${String(info.response ?? "")}`), { code: "EREJECTED" });
  return { messageId: info.messageId, accepted };
}
