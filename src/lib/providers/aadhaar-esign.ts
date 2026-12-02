/**
 * Aadhaar eSign (India, CCA "eSign Online Electronic Signature Service") via an ESP (eSign Service Provider).
 *
 * Real flow (ESP API 2.1/3.x):
 *   1. Xeal computes the SHA-256 of the PDF byte range to be signed (same placeholder approach as our seal).
 *   2. `createRequest` builds a signed eSign XML request (ASP ID, txn id, hash, auth mode OTP/biometric) and
 *      returns a redirect/form-post URL at the ESP where the signer authenticates with Aadhaar.
 *   3. The ESP posts back to our callback; `completeRequest` verifies the ESP response signature and returns
 *      the PKCS#7 signature + signer certificate (issued by the ESP CA for this one signature).
 *   4. Xeal embeds the PKCS#7 into the PDF placeholder.
 *
 * Only the interface and a mock exist today. A real adapter needs: ASP ID, ESP endpoint, our ASP signing key
 * (to sign requests), and the ESP's certificate (to verify responses).
 */
export interface AadhaarEsignRequestInput {
  transactionId: string;
  documentHashSha256: string; // hex of the byte range to be signed
  signerName: string;
  /** "otp" (Aadhaar OTP), "bio" (fingerprint) or "iris" */
  authMode: "otp" | "bio" | "iris";
  callbackUrl: string;
  /** Purpose shown to the signer by the ESP */
  reason: string;
}

export interface AadhaarEsignRequest {
  transactionId: string;
  /** Where to send the signer (GET) or the URL to form-post `formFields` to */
  redirectUrl: string;
  formFields?: Record<string, string>;
}

export interface AadhaarEsignResult {
  transactionId: string;
  status: "signed" | "failed" | "cancelled";
  /** DER PKCS#7 detached signature over the document hash */
  pkcs7?: Buffer;
  signerCertificatePem?: string;
  /** Name as on Aadhaar, returned by the ESP */
  signerNameAsPerAadhaar?: string;
  errorCode?: string;
  errorMessage?: string;
}

export interface AadhaarEsignProvider {
  readonly name: string;
  createRequest(input: AadhaarEsignRequestInput): Promise<AadhaarEsignRequest>;
  /** Parses and verifies the ESP callback body */
  completeRequest(callbackBody: Record<string, string>): Promise<AadhaarEsignResult>;
}

/** Mock ESP: "signs" instantly. Produces no real signature; for UI and flow development only. */
export class MockAadhaarEsignProvider implements AadhaarEsignProvider {
  readonly name = "mock";
  private pending = new Map<string, AadhaarEsignRequestInput>();

  async createRequest(input: AadhaarEsignRequestInput): Promise<AadhaarEsignRequest> {
    if (!/^[a-f0-9]{64}$/.test(input.documentHashSha256)) throw new Error("documentHashSha256 must be 64 hex chars");
    this.pending.set(input.transactionId, input);
    const url = new URL(input.callbackUrl);
    url.searchParams.set("txn", input.transactionId);
    url.searchParams.set("mock", "1");
    return { transactionId: input.transactionId, redirectUrl: url.toString() };
  }

  async completeRequest(body: Record<string, string>): Promise<AadhaarEsignResult> {
    const txn = body.txn;
    const req = txn ? this.pending.get(txn) : undefined;
    if (!req) return { transactionId: txn ?? "", status: "failed", errorCode: "ESP-404", errorMessage: "Unknown transaction" };
    this.pending.delete(txn);
    if (body.cancel === "1") return { transactionId: txn, status: "cancelled" };
    return { transactionId: txn, status: "signed", pkcs7: Buffer.alloc(0), signerNameAsPerAadhaar: req.signerName.toUpperCase() };
  }
}
