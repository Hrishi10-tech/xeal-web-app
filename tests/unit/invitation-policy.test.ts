import { describe, it, expect } from "vitest";
import { invitationState, acceptRefusal } from "@/lib/invitation-policy";

const now = new Date("2026-12-04T10:00:00Z");
const later = new Date("2026-12-10T10:00:00Z");
const pending = { email: "ada@acme.example", acceptedAt: null, revokedAt: null, expiresAt: later };
const ada = { email: "ada@acme.example", emailVerified: true };

describe("invitation state", () => {
  it("is pending until accepted, revoked (or declined) or expired", () => {
    expect(invitationState(pending, now)).toBe("pending");
    expect(invitationState({ ...pending, acceptedAt: now }, now)).toBe("accepted");
    expect(invitationState({ ...pending, revokedAt: now }, now)).toBe("revoked");
    expect(invitationState({ ...pending, expiresAt: new Date("2026-12-01T00:00:00Z") }, now)).toBe("expired");
  });
  it("revoked wins over accepted", () => {
    expect(invitationState({ ...pending, acceptedAt: now, revokedAt: now }, now)).toBe("revoked");
  });
});

describe("who may accept", () => {
  it("the invited address, confirmed, while pending", () => {
    expect(acceptRefusal(pending, ada, now)).toBeNull();
  });
  it("ignores case and spaces in the address", () => {
    expect(acceptRefusal(pending, { email: " Ada@ACME.example ", emailVerified: true }, now)).toBeNull();
  });
  it("refuses another address and names the invited one", () => {
    const r = acceptRefusal(pending, { email: "bob@acme.example", emailVerified: true }, now);
    expect(r).toMatchObject({ status: 403, code: "invite_wrong_user" });
    expect(r!.message).toContain("ada@acme.example");
  });
  it("keeps the email-confirmation step for unconfirmed sign-ups", () => {
    expect(acceptRefusal(pending, { ...ada, emailVerified: false }, now)).toMatchObject({ status: 403, code: "email_unverified" });
  });
  it("refuses used, withdrawn, declined and expired invitations", () => {
    for (const inv of [{ ...pending, acceptedAt: now }, { ...pending, revokedAt: now }, { ...pending, expiresAt: new Date("2026-12-01T00:00:00Z") }]) {
      expect(acceptRefusal(inv, ada, now)).toMatchObject({ status: 410, code: "invite_invalid" });
    }
  });
});
