/**
 * Identity verification (IDV) before signing: document + selfie liveness (Onfido, Veriff, Persona, IDfy,
 * HyperVerge, Digilocker...). The usual hosted flow: create a session → send the signer to the vendor's hosted
 * page or SDK → receive a webhook/poll the decision → record the result in the audit trail.
 * Only the interface and a mock exist today.
 */
export interface IdvSessionInput {
  referenceId: string; // our recipient id
  name: string;
  email: string;
  country?: string; // ISO 3166-1 alpha-2
  returnUrl: string;
  checks: ("document" | "selfie" | "liveness" | "aadhaar_offline" | "pan")[];
}

export interface IdvSession {
  sessionId: string;
  /** Hosted verification URL to send the signer to */
  url: string;
  expiresAt: Date;
}

export type IdvDecision = "approved" | "declined" | "review" | "pending" | "expired";

export interface IdvResult {
  sessionId: string;
  decision: IdvDecision;
  /** Name extracted from the ID document, to compare with the recipient name */
  documentName?: string;
  documentType?: string;
  documentCountry?: string;
  reasons?: string[];
  completedAt?: Date;
}

export interface IdvProvider {
  readonly name: string;
  createSession(input: IdvSessionInput): Promise<IdvSession>;
  getResult(sessionId: string): Promise<IdvResult>;
}

/** Mock: approves unless the name contains "decline" (handy for testing both paths). */
export class MockIdvProvider implements IdvProvider {
  readonly name = "mock";
  private sessions = new Map<string, IdvSessionInput>();

  async createSession(input: IdvSessionInput): Promise<IdvSession> {
    const sessionId = `idv_mock_${input.referenceId}_${Date.now().toString(36)}`;
    this.sessions.set(sessionId, input);
    const url = new URL(input.returnUrl);
    url.searchParams.set("idv_session", sessionId);
    return { sessionId, url: url.toString(), expiresAt: new Date(Date.now() + 30 * 60_000) };
  }

  async getResult(sessionId: string): Promise<IdvResult> {
    const s = this.sessions.get(sessionId);
    if (!s) return { sessionId, decision: "expired" };
    const decline = /decline/i.test(s.name);
    return {
      sessionId,
      decision: decline ? "declined" : "approved",
      documentName: s.name.toUpperCase(),
      documentType: "passport",
      documentCountry: s.country ?? "IN",
      reasons: decline ? ["document_name_mismatch"] : [],
      completedAt: new Date(),
    };
  }
}
