/**
 * e-Stamp (India): stamp duty paid electronically via SHCIL or a state e-stamping vendor. The vendor returns
 * a stamp certificate (unique certificate number + PDF) that is prepended to the agreement before signing.
 *
 * Real integration: purchase (state, article/description, consideration amount, first/second party, duty
 * payer) → certificate number + PDF; later status/verification by certificate number. Only the interface and
 * a mock exist today.
 */
export interface EStampPurchaseInput {
  state: string; // e.g. "KA", "MH", "DL"
  articleCode: string; // stamp duty article, e.g. "5(j)"
  description: string;
  considerationAmount: number; // INR
  stampDutyAmount: number; // INR
  firstParty: string;
  secondParty: string;
  dutyPaidBy: "first" | "second";
  idempotencyKey: string;
}

export interface EStampCertificate {
  certificateNumber: string; // e.g. IN-KA12345678901234X
  issuedAt: Date;
  state: string;
  stampDutyAmount: number;
  /** Stamp certificate PDF to prepend to the document */
  pdf: Buffer;
}

export interface EStampProvider {
  readonly name: string;
  purchase(input: EStampPurchaseInput): Promise<EStampCertificate>;
  verify(certificateNumber: string): Promise<{ valid: boolean; status: "active" | "locked" | "used" | "unknown" }>;
}

export class MockEStampProvider implements EStampProvider {
  readonly name = "mock";
  private issued = new Map<string, EStampCertificate>();
  private byKey = new Map<string, string>();

  async purchase(input: EStampPurchaseInput): Promise<EStampCertificate> {
    if (input.stampDutyAmount <= 0) throw new Error("Stamp duty must be positive");
    const existing = this.byKey.get(input.idempotencyKey);
    if (existing) return this.issued.get(existing)!;
    const certificateNumber = `IN-${input.state.toUpperCase()}${Date.now().toString().slice(-12)}MOCK`;
    // A real vendor returns their PDF; the mock returns a tiny placeholder PDF.
    const pdf = Buffer.from(
      "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj 3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF",
    );
    const cert = { certificateNumber, issuedAt: new Date(), state: input.state, stampDutyAmount: input.stampDutyAmount, pdf };
    this.issued.set(certificateNumber, cert);
    this.byKey.set(input.idempotencyKey, certificateNumber);
    return cert;
  }

  async verify(certificateNumber: string) {
    return this.issued.has(certificateNumber) ? { valid: true, status: "active" as const } : { valid: false, status: "unknown" as const };
  }
}
