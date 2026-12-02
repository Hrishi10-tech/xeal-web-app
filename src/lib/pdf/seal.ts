import forge from "node-forge";
import { readFileSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { PDFDocument } from "pdf-lib";
import { SignPdf } from "@signpdf/signpdf";
import { pdflibAddPlaceholder } from "@signpdf/placeholder-pdf-lib";
import { Signer, SUBFILTER_ADOBE_PKCS7_DETACHED } from "@signpdf/utils";

/**
 * Digital seal: a detached PKCS#7 (CMS) signature over the whole PDF using a P12 certificate.
 * Any byte change after sealing breaks the seal. Optional RFC 3161 timestamp from a TSA.
 */

const OID_TIMESTAMP_TOKEN = "1.2.840.113549.1.9.16.2.14";
const OID_MESSAGE_DIGEST = "1.2.840.113549.1.9.4";

export interface SealConfig {
  p12: Buffer;
  passphrase: string;
  tsaUrl?: string;
  tsaUsername?: string;
  tsaPassword?: string;
}

export function loadSealConfigFromEnv(e: {
  SIGNING_P12_BASE64: string;
  SIGNING_P12_PATH: string;
  SIGNING_P12_PASSPHRASE: string;
  TSA_URL: string;
  TSA_USERNAME: string;
  TSA_PASSWORD: string;
}): SealConfig {
  let p12: Buffer;
  if (e.SIGNING_P12_BASE64) p12 = Buffer.from(e.SIGNING_P12_BASE64, "base64");
  else if (e.SIGNING_P12_PATH) p12 = readFileSync(e.SIGNING_P12_PATH);
  else throw new Error("No signing certificate configured (SIGNING_P12_BASE64 or SIGNING_P12_PATH)");
  return {
    p12,
    passphrase: e.SIGNING_P12_PASSPHRASE,
    tsaUrl: e.TSA_URL || undefined,
    tsaUsername: e.TSA_USERNAME || undefined,
    tsaPassword: e.TSA_PASSWORD || undefined,
  };
}

interface KeyMaterial {
  key: forge.pki.rsa.PrivateKey;
  cert: forge.pki.Certificate;
  chain: forge.pki.Certificate[];
}

export function readP12(p12: Buffer, passphrase: string): KeyMaterial {
  const asn1 = forge.asn1.fromDer(forge.util.createBuffer(p12.toString("binary")));
  const parsed = forge.pkcs12.pkcs12FromAsn1(asn1, false, passphrase);
  const certBags = parsed.getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag] ?? [];
  const keyBags =
    parsed.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag })[forge.pki.oids.pkcs8ShroudedKeyBag] ??
    parsed.getBags({ bagType: forge.pki.oids.keyBag })[forge.pki.oids.keyBag] ??
    [];
  const key = keyBags[0]?.key as forge.pki.rsa.PrivateKey | undefined;
  if (!key) throw new Error("P12 contains no private key");
  const chain = certBags.map((b) => b.cert!).filter(Boolean);
  const cert = chain.find((c) => {
    const pub = c.publicKey as forge.pki.rsa.PublicKey;
    return pub.n.compareTo(key.n) === 0 && pub.e.compareTo(key.e) === 0;
  });
  if (!cert) throw new Error("P12 has no certificate matching its private key");
  return { key, cert, chain };
}

export function certFingerprint(cert: forge.pki.Certificate): string {
  const der = forge.asn1.toDer(forge.pki.certificateToAsn1(cert)).getBytes();
  return createHash("sha256").update(Buffer.from(der, "binary")).digest("hex");
}

export function certSummary(cert: forge.pki.Certificate) {
  const cn = (attrs: forge.pki.CertificateField[]) =>
    attrs.find((a) => a.shortName === "CN")?.value?.toString() ?? attrs.map((a) => `${a.shortName}=${a.value}`).join(", ");
  return {
    subject: cn(cert.subject.attributes),
    issuer: cn(cert.issuer.attributes),
    serial: cert.serialNumber,
    notBefore: cert.validity.notBefore.toISOString(),
    notAfter: cert.validity.notAfter.toISOString(),
    fingerprint: certFingerprint(cert),
    selfSigned: cert.isIssuer(cert),
  };
}

/** Requests an RFC 3161 timestamp token over `data` (the signature value). Returns the token's DER. */
export async function fetchTimestampToken(data: Buffer, cfg: Pick<SealConfig, "tsaUrl" | "tsaUsername" | "tsaPassword">): Promise<forge.asn1.Asn1> {
  const a = forge.asn1;
  const digest = createHash("sha256").update(data).digest();
  const nonce = randomBytes(8);
  nonce[0] &= 0x7f; // positive INTEGER
  const req = a.create(a.Class.UNIVERSAL, a.Type.SEQUENCE, true, [
    a.create(a.Class.UNIVERSAL, a.Type.INTEGER, false, a.integerToDer(1).getBytes()),
    a.create(a.Class.UNIVERSAL, a.Type.SEQUENCE, true, [
      a.create(a.Class.UNIVERSAL, a.Type.SEQUENCE, true, [
        a.create(a.Class.UNIVERSAL, a.Type.OID, false, a.oidToDer(forge.pki.oids.sha256).getBytes()),
        a.create(a.Class.UNIVERSAL, a.Type.NULL, false, ""),
      ]),
      a.create(a.Class.UNIVERSAL, a.Type.OCTETSTRING, false, digest.toString("binary")),
    ]),
    a.create(a.Class.UNIVERSAL, a.Type.INTEGER, false, nonce.toString("binary")),
    a.create(a.Class.UNIVERSAL, a.Type.BOOLEAN, false, String.fromCharCode(0xff)),
  ]);
  const body = Buffer.from(a.toDer(req).getBytes(), "binary");
  const headers: Record<string, string> = { "Content-Type": "application/timestamp-query" };
  if (cfg.tsaUsername) headers.Authorization = `Basic ${Buffer.from(`${cfg.tsaUsername}:${cfg.tsaPassword ?? ""}`).toString("base64")}`;
  const res = await fetch(cfg.tsaUrl!, { method: "POST", headers, body, signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`TSA responded ${res.status}`);
  const resp = a.fromDer(forge.util.createBuffer(Buffer.from(await res.arrayBuffer()).toString("binary")));
  const statusInfo = (resp.value as forge.asn1.Asn1[])[0];
  const status = a.derToInteger(forge.util.createBuffer((statusInfo.value as forge.asn1.Asn1[])[0].value as string));
  if (status !== 0 && status !== 1) throw new Error(`TSA rejected request (status ${status})`);
  const token = (resp.value as forge.asn1.Asn1[])[1];
  if (!token) throw new Error("TSA response has no token");
  return token;
}

/** @signpdf Signer: SHA-256 detached PKCS#7, optionally with an RFC 3161 timestamp as an unsigned attribute. */
export class XealSigner extends Signer {
  constructor(private cfg: SealConfig) {
    super();
  }

  async sign(pdfBuffer: Buffer, signingTime?: Date): Promise<Buffer> {
    const { key, cert, chain } = readP12(this.cfg.p12, this.cfg.passphrase);
    const p7 = forge.pkcs7.createSignedData();
    p7.content = forge.util.createBuffer(pdfBuffer.toString("binary"));
    for (const c of chain) p7.addCertificate(c);
    p7.addSigner({
      key,
      certificate: cert,
      digestAlgorithm: forge.pki.oids.sha256,
      authenticatedAttributes: [
        { type: forge.pki.oids.contentType, value: forge.pki.oids.data },
        { type: forge.pki.oids.signingTime, value: (signingTime ?? new Date()) as unknown as string },
        { type: forge.pki.oids.messageDigest },
      ],
    });
    p7.sign({ detached: true });
    const asn1 = p7.toAsn1();
    if (this.cfg.tsaUrl) {
      const signerInfo = findSignerInfo(asn1);
      const sigNode = (signerInfo.value as forge.asn1.Asn1[]).filter(
        (n) => n.tagClass === forge.asn1.Class.UNIVERSAL && n.type === forge.asn1.Type.OCTETSTRING,
      ).at(-1)!;
      const token = await fetchTimestampToken(Buffer.from(sigNode.value as string, "binary"), this.cfg);
      const a = forge.asn1;
      (signerInfo.value as forge.asn1.Asn1[]).push(
        a.create(a.Class.CONTEXT_SPECIFIC, 1, true, [
          a.create(a.Class.UNIVERSAL, a.Type.SEQUENCE, true, [
            a.create(a.Class.UNIVERSAL, a.Type.OID, false, a.oidToDer(OID_TIMESTAMP_TOKEN).getBytes()),
            a.create(a.Class.UNIVERSAL, a.Type.SET, true, [token]),
          ]),
        ]),
      );
    }
    return Buffer.from(forge.asn1.toDer(asn1).getBytes(), "binary");
  }
}

function findSignerInfo(contentInfo: forge.asn1.Asn1): forge.asn1.Asn1 {
  const signedData = ((contentInfo.value as forge.asn1.Asn1[])[1].value as forge.asn1.Asn1[])[0];
  const parts = signedData.value as forge.asn1.Asn1[];
  const signerInfos = parts[parts.length - 1];
  return (signerInfos.value as forge.asn1.Asn1[])[0];
}

export interface SealMeta {
  reason: string;
  location: string;
  contactInfo: string;
  name: string;
}

/** Adds a signature placeholder and signs. Input must be a complete PDF; output is the sealed PDF. */
export async function sealPdf(pdf: Buffer, cfg: SealConfig, meta: SealMeta, signingTime = new Date()): Promise<Buffer> {
  const doc = await PDFDocument.load(pdf);
  pdflibAddPlaceholder({
    pdfDoc: doc,
    reason: meta.reason,
    contactInfo: meta.contactInfo,
    name: meta.name,
    location: meta.location,
    signingTime,
    signatureLength: cfg.tsaUrl ? 24576 : 12288,
    subFilter: SUBFILTER_ADOBE_PKCS7_DETACHED,
    appName: "Xeal",
  });
  const withPlaceholder = Buffer.from(await doc.save({ useObjectStreams: false }));
  return new SignPdf().sign(withPlaceholder, new XealSigner(cfg), signingTime);
}

export interface SealVerification {
  hasSeal: boolean;
  /** Signature cryptographically valid over the signed byte ranges */
  signatureValid: boolean;
  /** Signed ranges cover the entire file (no bytes appended or changed after sealing) */
  coversWholeFile: boolean;
  /** Content digest matches messageDigest attribute */
  digestMatches: boolean;
  signer?: ReturnType<typeof certSummary>;
  signingTime?: string;
  timestamped: boolean;
  error?: string;
}

/** Verifies the last signature in a PDF. Pure, no DB. */
export function verifyPdfSeal(pdf: Buffer): SealVerification {
  const base: SealVerification = { hasSeal: false, signatureValid: false, coversWholeFile: false, digestMatches: false, timestamped: false };
  const text = pdf.toString("latin1");
  const re = /\/ByteRange\s*\[\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*\]/g;
  let m: RegExpExecArray | null;
  let last: RegExpExecArray | null = null;
  while ((m = re.exec(text))) last = m;
  if (!last) return base;
  const [a, b, c, d] = last.slice(1, 5).map(Number);
  try {
    if (a !== 0 || b <= 0 || c <= b || c + d > pdf.length) return { ...base, hasSeal: true, error: "Malformed ByteRange" };
    const contentsHex = text.slice(b, c).replace(/[<>\s]/g, "");
    const der = Buffer.from(contentsHex, "hex");
    const signed = Buffer.concat([pdf.subarray(a, a + b), pdf.subarray(c, c + d)]);
    const coversWholeFile = c + d === pdf.length;

    const fa = forge.asn1;
    const root = fa.fromDer(forge.util.createBuffer(der.toString("binary")), { parseAllBytes: false } as never);
    const signedData = ((root.value as forge.asn1.Asn1[])[1].value as forge.asn1.Asn1[])[0];
    const sdParts = signedData.value as forge.asn1.Asn1[];
    const certsNode = sdParts.find((n) => n.tagClass === fa.Class.CONTEXT_SPECIFIC && n.type === 0);
    const certs = ((certsNode?.value as forge.asn1.Asn1[]) ?? []).map((n) => forge.pki.certificateFromAsn1(n));
    const signerInfo = ((sdParts[sdParts.length - 1].value as forge.asn1.Asn1[]))[0];
    const siParts = signerInfo.value as forge.asn1.Asn1[];
    const authAttrs = siParts.find((n) => n.tagClass === fa.Class.CONTEXT_SPECIFIC && n.type === 0);
    const unauth = siParts.find((n) => n.tagClass === fa.Class.CONTEXT_SPECIFIC && n.type === 1);
    const sigNode = siParts.filter((n) => n.tagClass === fa.Class.UNIVERSAL && n.type === fa.Type.OCTETSTRING).at(-1);
    if (!authAttrs || !sigNode) return { ...base, hasSeal: true, coversWholeFile, error: "Unsupported signature structure" };

    let messageDigest: string | undefined;
    let signingTime: string | undefined;
    for (const attr of authAttrs.value as forge.asn1.Asn1[]) {
      const [oidNode, setNode] = attr.value as forge.asn1.Asn1[];
      const oid = fa.derToOid(forge.util.createBuffer(oidNode.value as string));
      const v = (setNode.value as forge.asn1.Asn1[])[0];
      if (oid === OID_MESSAGE_DIGEST) messageDigest = Buffer.from(v.value as string, "binary").toString("hex");
      if (oid === forge.pki.oids.signingTime) {
        try {
          signingTime = (v.type === fa.Type.UTCTIME ? fa.utcTimeToDate(v.value as string) : fa.generalizedTimeToDate(v.value as string)).toISOString();
        } catch {
          /* ignore */
        }
      }
    }
    const contentDigest = createHash("sha256").update(signed).digest("hex");
    const digestMatches = messageDigest === contentDigest;

    // Signature is over DER(SET OF authenticated attributes)
    const attrsSet = fa.create(fa.Class.UNIVERSAL, fa.Type.SET, true, authAttrs.value as forge.asn1.Asn1[]);
    const md = forge.md.sha256.create();
    md.update(fa.toDer(attrsSet).getBytes());
    const sigBytes = sigNode.value as string;
    let signerCert: forge.pki.Certificate | undefined;
    for (const cert of certs) {
      try {
        if ((cert.publicKey as forge.pki.rsa.PublicKey).verify(md.digest().bytes(), sigBytes)) {
          signerCert = cert;
          break;
        }
      } catch {
        /* try next */
      }
    }
    const timestamped = Boolean(
      unauth &&
        (unauth.value as forge.asn1.Asn1[]).some((attr) => {
          const oidNode = (attr.value as forge.asn1.Asn1[])[0];
          return fa.derToOid(forge.util.createBuffer(oidNode.value as string)) === OID_TIMESTAMP_TOKEN;
        }),
    );
    return {
      hasSeal: true,
      signatureValid: Boolean(signerCert) && digestMatches,
      coversWholeFile,
      digestMatches,
      signer: signerCert ? certSummary(signerCert) : undefined,
      signingTime,
      timestamped,
    };
  } catch (err) {
    if (process.env.XEAL_DEBUG) console.error(err);
    return { ...base, hasSeal: true, error: `Could not parse signature: ${(err as Error).message}` };
  }
}
