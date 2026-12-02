import { describe, it, expect, beforeAll } from "vitest";
import forge from "node-forge";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { readFileSync } from "node:fs";
import path from "node:path";
import { sealPdf, verifyPdfSeal, readP12, certFingerprint, type SealConfig } from "@/lib/pdf/seal";
import { stampFields } from "@/lib/pdf/stamp";
import { appendCertificate } from "@/lib/pdf/certificate";
import { placeBox } from "@/lib/pdf/geometry";
import { inspectPdf, UploadValidationError } from "@/lib/pdf/inspect";

function makeP12(cn: string): Buffer {
  const keys = forge.pki.rsa.generateKeyPair(1024);
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = "01";
  cert.validity.notBefore = new Date(Date.now() - 1000);
  cert.validity.notAfter = new Date(Date.now() + 86400_000);
  cert.setSubject([{ name: "commonName", value: cn }]);
  cert.setIssuer([{ name: "commonName", value: cn }]);
  cert.sign(keys.privateKey, forge.md.sha256.create());
  const asn1 = forge.pkcs12.toPkcs12Asn1(keys.privateKey, [cert], "pw", { algorithm: "3des" });
  return Buffer.from(forge.asn1.toDer(asn1).getBytes(), "binary");
}

async function samplePdf(pages = 1) {
  const d = await PDFDocument.create();
  const f = await d.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < pages; i++) d.addPage([612, 792]).drawText(`Page ${i + 1}`, { x: 50, y: 700, font: f, size: 18 });
  return Buffer.from(await d.save());
}

const meta = { reason: "test", location: "test", contactInfo: "test@example.com", name: "Xeal" };
let cfg: SealConfig;
let other: SealConfig;

beforeAll(() => {
  cfg = { p12: makeP12("Xeal Test Seal"), passphrase: "pw" };
  other = { p12: makeP12("Someone Else"), passphrase: "pw" };
});

describe("PDF sealing", () => {
  it("produces a valid seal covering the whole file", async () => {
    const sealed = await sealPdf(await samplePdf(), cfg, meta);
    const v = verifyPdfSeal(sealed);
    expect(v.hasSeal).toBe(true);
    expect(v.signatureValid).toBe(true);
    expect(v.coversWholeFile).toBe(true);
    expect(v.digestMatches).toBe(true);
    expect(v.signer?.subject).toBe("Xeal Test Seal");
    expect(v.signer?.fingerprint).toBe(certFingerprint(readP12(cfg.p12, cfg.passphrase).cert));
  });

  it("breaks when any signed byte changes", async () => {
    const sealed = await sealPdf(await samplePdf(), cfg, meta);
    const t = Buffer.from(sealed);
    t[100] = t[100] ^ 0x01;
    const v = verifyPdfSeal(t);
    expect(v.signatureValid).toBe(false);
    expect(v.digestMatches).toBe(false);
  });

  it("flags bytes appended after sealing (incremental update)", async () => {
    const sealed = await sealPdf(await samplePdf(), cfg, meta);
    const v = verifyPdfSeal(Buffer.concat([sealed, Buffer.from("\n1 0 obj\n<< >>\nendobj\n%%EOF\n")]));
    expect(v.coversWholeFile).toBe(false);
  });

  it("reports a different signer for a different certificate", async () => {
    const sealed = await sealPdf(await samplePdf(), other, meta);
    const v = verifyPdfSeal(sealed);
    expect(v.signatureValid).toBe(true);
    expect(v.signer?.fingerprint).not.toBe(certFingerprint(readP12(cfg.p12, cfg.passphrase).cert));
  });

  it("reports no seal on an unsigned PDF", async () => {
    expect(verifyPdfSeal(await samplePdf()).hasSeal).toBe(false);
  });

  it("seals a stamped document with a certificate page", async () => {
    const original = readFileSync(path.join(process.cwd(), "assets/sample/sample-agreement.pdf"));
    const stamped = await stampFields(original, [
      { type: "NAME", page: 1, x: 0.1, y: 0.5, w: 0.3, h: 0.03, value: "Ada Lovelace — ✓ unicode" },
      { type: "CHECKBOX", page: 0, x: 0.1, y: 0.9, w: 0.03, h: 0.023, value: "true" },
      { type: "DATE_SIGNED", page: 1, x: 0.56, y: 0.45, w: 0.2, h: 0.03, value: "Dec 01, 2026" },
    ]);
    const withCert = await appendCertificate(stamped, {
      envelopeId: "env_test",
      title: "Test",
      orgName: "Org",
      senderName: "Sender",
      senderEmail: "s@example.com",
      routing: "SEQUENTIAL",
      createdAt: new Date(),
      sentAt: new Date(),
      completedAt: new Date(),
      documentName: "sample.pdf",
      pageCount: 2,
      documentSha256: "a".repeat(64),
      recipients: [
        {
          name: "Ada",
          email: "ada@example.com",
          role: "SIGNER",
          status: "COMPLETED",
          routingOrder: 1,
          ip: "203.0.113.1",
          userAgent: "UA",
          timezone: "UTC",
          sentAt: new Date(),
          viewedAt: new Date(),
          otpVerifiedAt: new Date(),
          consentedAt: new Date(),
          completedAt: new Date(),
          authMethod: "Email one-time code",
        },
      ],
      events: [{ seq: 1, type: "envelope.created", createdAt: new Date(), actor: "s@example.com", ip: "203.0.113.1", hash: "b".repeat(64) }],
      chainHead: "b".repeat(64),
      verifyUrl: "http://localhost:3000/verify",
      part11: false,
    });
    const doc = await PDFDocument.load(withCert);
    expect(doc.getPageCount()).toBe(3);
    const sealed = await sealPdf(withCert, cfg, meta);
    expect(verifyPdfSeal(sealed).signatureValid).toBe(true);
  });
});

describe("geometry", () => {
  const crop = { x: 0, y: 0, width: 612, height: 792 };
  it("maps top-left fractions to PDF user space for unrotated pages", () => {
    const b = placeBox({ x: 0.1, y: 0.1, w: 0.2, h: 0.05 }, crop, 0);
    expect(b.x).toBeCloseTo(61.2);
    expect(b.y).toBeCloseTo(792 - 0.15 * 792);
    expect(b.width).toBeCloseTo(122.4);
    expect(b.rotate).toBe(0);
  });
  it("swaps axes for 90° pages", () => {
    // Displayed size is 792 x 612. Box at the displayed top-left corner.
    const b = placeBox({ x: 0, y: 0, w: 0.5, h: 0.1 }, crop, 90);
    expect(b.width).toBeCloseTo(396);
    expect(b.height).toBeCloseTo(61.2);
    expect(b.x).toBeCloseTo(61.2);
    expect(b.y).toBeCloseTo(0);
  });
});

describe("upload validation", () => {
  it("rejects non-PDF bytes even with a .pdf name", async () => {
    await expect(inspectPdf(Buffer.from("hello world, not a pdf"), 1e6)).rejects.toBeInstanceOf(UploadValidationError);
  });
  it("rejects oversize files", async () => {
    await expect(inspectPdf(await samplePdf(), 10)).rejects.toThrow(/larger than/);
  });
  it("reads page geometry", async () => {
    const info = await inspectPdf(await samplePdf(2), 1e6);
    expect(info.pageCount).toBe(2);
    expect(info.pages[0]).toEqual({ width: 612, height: 792, rotation: 0 });
  });
});
