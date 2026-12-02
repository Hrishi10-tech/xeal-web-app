/** Minimal Mailpit API client for E2E tests. */
export const MAILPIT = process.env.MAILPIT_URL ?? "http://localhost:8025";

export interface MailSummary {
  ID: string;
  Subject: string;
  To: { Address: string }[];
  Attachments: number;
}

export interface MailFull {
  ID: string;
  Subject: string;
  Text: string;
  HTML: string;
  Attachments: { FileName: string; ContentType: string; PartID: string; Size: number }[];
  Inline: { FileName: string; ContentID: string }[];
}

export async function searchMail(query: string): Promise<MailSummary[]> {
  const res = await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(query)}&limit=200`);
  const j = await res.json();
  return j.messages ?? [];
}

export async function getMail(id: string): Promise<MailFull> {
  return (await fetch(`${MAILPIT}/api/v1/message/${id}`)).json();
}

export async function waitForMail(to: string, subject: RegExp, opts: { timeoutMs?: number; exclude?: string[] } = {}): Promise<MailFull> {
  const deadline = Date.now() + (opts.timeoutMs ?? 30_000);
  while (Date.now() < deadline) {
    const list = await searchMail(`to:${to}`);
    const hit = list.find((m) => subject.test(m.Subject) && !opts.exclude?.includes(m.ID));
    if (hit) return getMail(hit.ID);
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`No email to ${to} matching ${subject} within timeout`);
}

export function extractSigningLink(mail: MailFull): string {
  const m = mail.Text.match(/https?:\/\/[^\s]+\/s\/[A-Za-z0-9_-]+/);
  if (!m) throw new Error("No signing link in email");
  return m[0];
}

export async function attachment(mailId: string, partId: string): Promise<Buffer> {
  const res = await fetch(`${MAILPIT}/api/v1/message/${mailId}/part/${partId}`);
  return Buffer.from(await res.arrayBuffer());
}
