import { PDFDocument, rgb, type PDFFont, type PDFPage, type PDFImage } from "pdf-lib";
import { embedInter, drawable, wordmarkBlackPng } from "@/lib/pdf/fonts";

export interface CertificateRecipient {
  name: string;
  email: string;
  role: string;
  status: string;
  routingOrder: number;
  ip: string | null;
  userAgent: string | null;
  timezone: string | null;
  sentAt: Date | null;
  viewedAt: Date | null;
  otpVerifiedAt: Date | null;
  consentedAt: Date | null;
  completedAt: Date | null;
  authMethod: string;
  meaning?: string | null;
  signatureDataUrl?: string | null;
  attachments?: { name: string; sha256: string }[];
}

export interface CertificateEvent {
  seq: number;
  type: string;
  createdAt: Date;
  actor: string;
  ip: string | null;
  hash: string;
}

export interface CertificateData {
  envelopeId: string;
  title: string;
  orgName: string;
  senderName: string;
  senderEmail: string;
  routing: string;
  createdAt: Date;
  sentAt: Date | null;
  completedAt: Date;
  documentName: string;
  pageCount: number;
  documentSha256: string;
  recipients: CertificateRecipient[];
  events: CertificateEvent[];
  chainHead: string;
  verifyUrl: string;
  part11: boolean;
}

const BLACK = rgb(0, 0, 0);
const INK = rgb(0.07, 0.07, 0.07);
const MUTED = rgb(0.42, 0.42, 0.42);
const RULE = rgb(0.86, 0.86, 0.86);
const GREEN = rgb(0x3d / 255, 0xdc / 255, 0x97 / 255);
const GREEN_DARK = rgb(0.09, 0.55, 0.35);

export function fmtUtc(d: Date | null | undefined): string {
  if (!d) return "—";
  return d.toISOString().replace("T", " ").replace(/\.\d{3}Z$/, " UTC");
}

class Writer {
  page!: PDFPage;
  y = 0;
  readonly W = 612;
  readonly H = 792;
  readonly M = 44;
  pageNo = 0;
  constructor(
    private doc: PDFDocument,
    private fonts: { regular: PDFFont; bold: PDFFont },
    private logo: PDFImage,
    private envelopeId: string,
  ) {}

  newPage() {
    this.page = this.doc.addPage([this.W, this.H]);
    this.pageNo++;
    // Dark header band with the wordmark (black-background asset belongs on a dark band).
    this.page.drawRectangle({ x: 0, y: this.H - 64, width: this.W, height: 64, color: BLACK });
    const lh = 52;
    const lw = (this.logo.width / this.logo.height) * lh;
    this.page.drawImage(this.logo, { x: this.M - 18, y: this.H - 58, width: lw, height: lh });
    this.text("Certificate of Completion", this.W - this.M - this.fonts.bold.widthOfTextAtSize("Certificate of Completion", 11), this.H - 37, 11, this.fonts.bold, rgb(1, 1, 1));
    this.page.drawLine({ start: { x: 0, y: this.H - 64 }, end: { x: this.W, y: this.H - 64 }, thickness: 2, color: GREEN });
    this.text(`Envelope ${this.envelopeId}`, this.M, 24, 7.5, this.fonts.regular, MUTED);
    this.y = this.H - 64 - 30;
  }

  ensure(h: number) {
    if (this.y - h < 48) this.newPage();
  }

  text(t: string, x: number, y: number, size: number, font: PDFFont, color = INK) {
    this.page.drawText(drawable(font, t), { x, y, size, font, color });
  }

  heading(t: string) {
    this.ensure(34);
    this.y -= 6;
    this.text(t, this.M, this.y, 12.5, this.fonts.bold);
    this.y -= 8;
    this.page.drawLine({ start: { x: this.M, y: this.y }, end: { x: this.W - this.M, y: this.y }, thickness: 0.75, color: RULE });
    this.y -= 16;
  }

  kv(k: string, v: string, opts: { mono?: boolean; color?: typeof INK } = {}) {
    const size = 9;
    const lines = this.wrap(v, this.W - this.M * 2 - 140, size, this.fonts.regular);
    this.ensure(12 * lines.length + 2);
    this.text(k, this.M, this.y, size, this.fonts.bold, MUTED);
    lines.forEach((ln, i) => this.text(ln, this.M + 140, this.y - i * 12, opts.mono ? 8.5 : size, this.fonts.regular, opts.color ?? INK));
    this.y -= 12 * lines.length + 2;
  }

  wrap(t: string, maxW: number, size: number, font: PDFFont): string[] {
    const safe = drawable(font, t);
    const words = safe.split(/(\s+)/);
    const out: string[] = [];
    let line = "";
    for (const w of words) {
      const cand = line + w;
      if (font.widthOfTextAtSize(cand, size) <= maxW) {
        line = cand;
        continue;
      }
      if (line.trim()) out.push(line.trim());
      // Hard-break long tokens (hashes, user agents)
      let rest = w.trim();
      while (font.widthOfTextAtSize(rest, size) > maxW) {
        let n = rest.length;
        while (n > 1 && font.widthOfTextAtSize(rest.slice(0, n), size) > maxW) n--;
        out.push(rest.slice(0, n));
        rest = rest.slice(n);
      }
      line = rest;
    }
    if (line.trim()) out.push(line.trim());
    return out.length ? out : ["—"];
  }
}

/** Appends Certificate of Completion page(s) to a PDF. Returns the new bytes. */
export async function appendCertificate(pdf: Buffer, data: CertificateData): Promise<Buffer> {
  const doc = await PDFDocument.load(pdf);
  const fonts = await embedInter(doc);
  const logo = await doc.embedPng(await wordmarkBlackPng());
  const w = new Writer(doc, fonts, logo, data.envelopeId);
  w.newPage();

  // Status pill
  w.page.drawRectangle({ x: w.M, y: w.y - 6, width: 96, height: 20, color: GREEN, borderWidth: 0 });
  w.text("COMPLETED", w.M + 18, w.y, 9.5, fonts.bold, rgb(0.04, 0.04, 0.04));
  w.text(drawable(fonts.bold, data.title).slice(0, 80), w.M + 108, w.y, 12, fonts.bold);
  w.y -= 30;

  w.heading("Envelope");
  w.kv("Envelope ID", data.envelopeId, { mono: true });
  w.kv("Subject", data.title);
  w.kv("Sender", `${data.senderName} <${data.senderEmail}>`);
  w.kv("Organization", data.orgName);
  w.kv("Routing", data.routing === "SEQUENTIAL" ? "Sequential" : "Parallel");
  w.kv("Created", fmtUtc(data.createdAt));
  w.kv("Sent", fmtUtc(data.sentAt));
  w.kv("Completed", fmtUtc(data.completedAt));
  if (data.part11) w.kv("Compliance mode", "21 CFR Part 11 controls enabled");

  w.heading("Document");
  w.kv("File", data.documentName);
  w.kv("Pages", String(data.pageCount));
  w.kv("Original SHA-256", data.documentSha256, { mono: true });

  w.heading("Signers and recipients");
  for (const r of data.recipients) {
    const sig = r.signatureDataUrl?.match(/^data:image\/png;base64,(.+)$/);
    w.ensure(sig ? 150 : 110);
    w.text(`${r.name}`, w.M, w.y, 10.5, fonts.bold);
    const roleLabel = `${r.role.toLowerCase()} · order ${r.routingOrder} · ${r.status.toLowerCase()}`;
    w.text(roleLabel, w.M + fonts.bold.widthOfTextAtSize(drawable(fonts.bold, r.name), 10.5) + 10, w.y, 8.5, fonts.regular, MUTED);
    w.y -= 15;
    if (sig) {
      const img = await doc.embedPng(Buffer.from(sig[1], "base64"));
      const h = 38;
      const iw = Math.min(170, (img.width / img.height) * h);
      const ih = (iw / img.width) * img.height;
      w.page.drawRectangle({ x: w.W - w.M - 184, y: w.y - 44, width: 184, height: 52, borderColor: RULE, borderWidth: 0.75 });
      w.page.drawImage(img, { x: w.W - w.M - 177, y: w.y - 40, width: iw, height: ih });
    }
    w.kv("Email", r.email);
    w.kv("Authentication", r.authMethod);
    if (r.meaning) w.kv("Signature meaning", r.meaning);
    w.kv("Emailed", r.sentAt ? fmtUtc(r.sentAt) : r.authMethod.startsWith("Email") || r.authMethod.startsWith("SMS") ? "Not confirmed" : "Not emailed (signed via session, embed or in person)");
    w.kv("Viewed", fmtUtc(r.viewedAt));
    if (r.role !== "CC") {
      w.kv("Identity verified", fmtUtc(r.otpVerifiedAt));
      w.kv("E-sign consent", fmtUtc(r.consentedAt));
      w.kv(r.role === "APPROVER" ? "Approved" : "Signed", fmtUtc(r.completedAt), { color: r.completedAt ? GREEN_DARK : INK });
      w.kv("IP address", r.ip ?? "—");
      w.kv("Time zone", r.timezone ?? "—");
      w.kv("User agent", r.userAgent ?? "—");
      for (const a of r.attachments ?? []) w.kv("Attachment", `${a.name} · SHA-256 ${a.sha256}`);
    }
    w.y -= 8;
  }

  w.heading("Audit trail (hash-chained)");
  for (const e of data.events) {
    w.ensure(26);
    w.text(`#${e.seq}`, w.M, w.y, 8.5, fonts.bold, MUTED);
    w.text(e.type, w.M + 28, w.y, 8.5, fonts.bold);
    w.text(fmtUtc(e.createdAt), w.M + 200, w.y, 8.5, fonts.regular);
    w.text(drawable(fonts.regular, e.actor).slice(0, 44), w.M + 330, w.y, 8.5, fonts.regular, MUTED);
    w.y -= 11;
    w.text(`IP ${e.ip ?? "—"}  ·  hash ${e.hash}`, w.M + 28, w.y, 7, fonts.regular, MUTED);
    w.y -= 13;
  }
  w.y -= 4;
  w.kv("Chain head", data.chainHead, { mono: true });

  w.heading("Seal");
  const lines = w.wrap(
    `This document and certificate are sealed with a PKCS#7 digital signature by Xeal. Any change to the file after sealing invalidates the seal. Verify this file at ${data.verifyUrl}. All times are UTC.`,
    w.W - w.M * 2,
    9,
    fonts.regular,
  );
  for (const ln of lines) {
    w.ensure(12);
    w.text(ln, w.M, w.y, 9, fonts.regular);
    w.y -= 12;
  }

  return Buffer.from(await doc.save({ useObjectStreams: false }));
}
