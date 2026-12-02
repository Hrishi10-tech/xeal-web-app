/**
 * DSC (Digital Signature Certificate) token signing: the signer's own Class 3 certificate lives on a USB
 * token (ePass2003, ProxKey, WatchData...). Browsers cannot reach PKCS#11 tokens directly, so real
 * deployments use a small local "signer bridge" (e.g. emBridge, a WebSocket agent on 127.0.0.1) that:
 *   1. lists certificates on the token (`listCertificates`),
 *   2. signs a SHA-256 hash with the chosen certificate after the user enters the token PIN (`signHash`).
 * Xeal then embeds the returned PKCS#7 into the PDF placeholder, the same way as the platform seal.
 *
 * The bridge runs on the signer's machine, so this interface is implemented by a browser-side client that
 * talks to the bridge, plus a server-side verifier. Only the interface and a mock exist today.
 */
export interface DscCertificate {
  id: string;
  subject: string;
  issuer: string;
  serial: string;
  notAfter: string;
  /** e.g. "Class 3 Individual", from the certificate policies */
  class?: string;
  pem: string;
}

export interface DscSignRequest {
  certificateId: string;
  hashSha256Hex: string;
}

export interface DscSignResult {
  pkcs7: Buffer;
  certificatePem: string;
  signedAt: Date;
}

export interface DscProvider {
  readonly name: string;
  isAvailable(): Promise<boolean>;
  listCertificates(): Promise<DscCertificate[]>;
  signHash(req: DscSignRequest): Promise<DscSignResult>;
}

export class MockDscProvider implements DscProvider {
  readonly name = "mock";
  private certs: DscCertificate[] = [
    {
      id: "mock-1",
      subject: "CN=Test Signer, O=Personal, C=IN",
      issuer: "CN=Mock CA 2026, O=Mock eMudhra, C=IN",
      serial: "0A1B2C",
      notAfter: "2028-12-31T23:59:59Z",
      class: "Class 3 Individual",
      pem: "-----BEGIN CERTIFICATE-----\nMOCK\n-----END CERTIFICATE-----",
    },
  ];
  async isAvailable() {
    return true;
  }
  async listCertificates() {
    return this.certs;
  }
  async signHash(req: DscSignRequest): Promise<DscSignResult> {
    const cert = this.certs.find((c) => c.id === req.certificateId);
    if (!cert) throw new Error("Certificate not found on token");
    if (!/^[a-f0-9]{64}$/.test(req.hashSha256Hex)) throw new Error("hashSha256Hex must be 64 hex chars");
    return { pkcs7: Buffer.alloc(0), certificatePem: cert.pem, signedAt: new Date() };
  }
}
