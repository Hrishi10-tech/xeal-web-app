import { describe, it, expect } from "vitest";
import { providers, pick } from "@/lib/providers";

const HASH = "a".repeat(64);

describe("P2 provider mocks", () => {
  it("Aadhaar eSign: request → callback → signed", async () => {
    const p = providers.aadhaarEsign();
    const req = await p.createRequest({ transactionId: "t1", documentHashSha256: HASH, signerName: "Asha Rao", authMode: "otp", callbackUrl: "http://localhost:3000/esign/callback", reason: "NDA" });
    expect(req.redirectUrl).toContain("txn=t1");
    const res = await p.completeRequest({ txn: "t1" });
    expect(res.status).toBe("signed");
    expect(res.signerNameAsPerAadhaar).toBe("ASHA RAO");
    expect((await p.completeRequest({ txn: "t1" })).status).toBe("failed"); // single use
  });
  it("Aadhaar eSign rejects a malformed hash", async () => {
    await expect(providers.aadhaarEsign().createRequest({ transactionId: "t2", documentHashSha256: "xyz", signerName: "A", authMode: "otp", callbackUrl: "http://x/cb", reason: "r" })).rejects.toThrow();
  });
  it("DSC: lists token certificates and signs a hash", async () => {
    const p = providers.dsc();
    const [cert] = await p.listCertificates();
    const r = await p.signHash({ certificateId: cert.id, hashSha256Hex: HASH });
    expect(r.certificatePem).toContain("CERTIFICATE");
    await expect(p.signHash({ certificateId: "nope", hashSha256Hex: HASH })).rejects.toThrow();
  });
  it("eStamp: purchase is idempotent and verifiable", async () => {
    const p = providers.estamp();
    const input = { state: "KA", articleCode: "5(j)", description: "Agreement", considerationAmount: 0, stampDutyAmount: 200, firstParty: "A", secondParty: "B", dutyPaidBy: "first" as const, idempotencyKey: "k1" };
    const a = await p.purchase(input);
    const b = await p.purchase(input);
    expect(a.certificateNumber).toBe(b.certificateNumber);
    expect(a.pdf.subarray(0, 5).toString()).toBe("%PDF-");
    expect((await p.verify(a.certificateNumber)).valid).toBe(true);
  });
  it("IDV: approves, and declines on request", async () => {
    const p = providers.idv();
    const ok = await p.createSession({ referenceId: "r1", name: "Ravi", email: "r@x.com", returnUrl: "http://x/return", checks: ["document", "selfie"] });
    expect((await p.getResult(ok.sessionId)).decision).toBe("approved");
    const no = await p.createSession({ referenceId: "r2", name: "Please Decline", email: "d@x.com", returnUrl: "http://x/return", checks: ["document"] });
    expect((await p.getResult(no.sessionId)).decision).toBe("declined");
  });
  it("unknown provider names fail loudly", () => {
    expect(() => pick("eStamp", "nonexistent", { mock: () => 1 })).toThrow(/Unknown eStamp provider "nonexistent"/);
    expect(pick("eStamp", undefined, { mock: () => 42 })).toBe(42);
  });
});
