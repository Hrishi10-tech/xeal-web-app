import { readFileSync } from "node:fs";
import path from "node:path";
import type { APIRequestContext, BrowserContext } from "@playwright/test";
import { MAILPIT, searchMail, waitForMail } from "./mailpit";

export const BASE = process.env.E2E_BASE_URL ?? "http://localhost:3000";
export const SAMPLE_PDF = path.join(process.cwd(), "assets/sample/sample-agreement.pdf");

export const uid = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** Signs up through the API on the given context and follows the verification email. */
export async function signUpVerified(ctx: BrowserContext, user: { name: string; email: string; password: string }) {
  const r = ctx.request;
  const res = await r.post(`${BASE}/api/auth/sign-up/email`, { data: user, headers: { Origin: BASE } });
  if (!res.ok()) throw new Error(`sign-up failed: ${res.status()} ${await res.text()}`);
  await verifyFromEmail(r, user.email);
}

export async function verifyFromEmail(r: APIRequestContext, email: string) {
  const mail = await waitForMail(email, /Confirm your email/);
  const link = mail.Text.match(/https?:\/\/\S+verify-email\S+/)![0];
  const res = await r.get(link, { maxRedirects: 0 });
  if (res.status() >= 400) throw new Error(`verification failed: ${res.status()}`);
}

/** Uploads the sample PDF and saves a draft. Returns envelope id and server recipients. */
export async function createDraft(
  r: APIRequestContext,
  draft: { title: string; routing: "SEQUENTIAL" | "PARALLEL"; recipients: { key: string; name: string; email: string; role: "SIGNER" | "APPROVER" | "CC"; routingOrder: number }[]; notifyOnSign?: boolean },
  opts: { pdf?: Buffer } = {},
) {
  const up = await r.post(`${BASE}/api/envelopes`, {
    headers: { Origin: BASE },
    multipart: { file: { name: "contract.pdf", mimeType: "application/pdf", buffer: opts.pdf ?? readFileSync(SAMPLE_PDF) } },
  });
  if (!up.ok()) throw new Error(`upload failed: ${up.status()} ${await up.text()}`);
  const { id } = await up.json();
  const fields = draft.recipients
    .filter((x) => x.role === "SIGNER")
    .map((x, i) => ({ recipientKey: x.key, type: "SIGNATURE", page: 1, x: 0.1, y: 0.43 + i * 0.2, w: 0.3, h: 0.06, required: true }));
  const put = await r.put(`${BASE}/api/envelopes/${id}`, { headers: { Origin: BASE }, data: { ...draft, fields } });
  if (!put.ok()) throw new Error(`draft failed: ${put.status()} ${await put.text()}`);
  return { id: id as string, envelope: await put.json() };
}

/** Completes signing for one recipient through the signer API (email OTP). */
export async function signViaApi(r: APIRequestContext, email: string, signature: string) {
  const mail = await waitForMail(email, /to sign/);
  const token = mail.Text.match(/\/s\/([A-Za-z0-9_-]+)/)![1];
  const api = (p: string, data: unknown = {}) => r.post(`${BASE}/api/sign/${token}${p}`, { data, headers: { Origin: BASE } });
  const otpSent = await api("/otp/send", { channel: "email" });
  if (!otpSent.ok()) throw new Error(`otp send failed: ${otpSent.status()}`);
  const code = (await waitForMail(email, /verification code/)).Subject.match(/(\d{6})/)![1];
  if (!(await api("/otp/verify", { code })).ok()) throw new Error("otp verify failed");
  if (!(await api("/consent")).ok()) throw new Error("consent failed");
  const st = await (await r.get(`${BASE}/api/sign/${token}`)).json();
  const submit = await api("/submit", { values: st.fields.map((f: { id: string; type: string }) => ({ fieldId: f.id, value: f.type === "SIGNATURE" ? signature : "x" })) });
  if (!submit.ok()) throw new Error(`submit failed: ${submit.status()} ${await submit.text()}`);
  return token;
}

/** A small, valid PNG signature (1×1 black pixel scaled by the stamper). */
export const PNG_SIGNATURE =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

export async function countMail(to: string, subject: RegExp) {
  return (await searchMail(`to:${to}`)).filter((m) => subject.test(m.Subject)).length;
}

export async function setSmtpChaos(failPercent: number) {
  const res = await fetch(`${MAILPIT}/api/v1/chaos`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ Recipient: { ErrorCode: 451, Probability: failPercent } }),
  });
  if (!res.ok) throw new Error("Mailpit chaos is not enabled (start Mailpit with --enable-chaos)");
}

export async function waitFor<T>(fn: () => Promise<T | null | undefined | false>, timeoutMs = 30_000, intervalMs = 250): Promise<T> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error("waitFor timed out");
}
