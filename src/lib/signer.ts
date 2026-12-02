import { cookies } from "next/headers";
import { resolveSigningToken } from "@/lib/envelopes/service";
import { decodeSignerSession, encodeSignerSession, signerCookieName, signerCookieOptions, type SignerSession } from "@/lib/signer-session";
import { HttpError } from "@/lib/http";

const ERROR_MESSAGES: Record<string, { status: number; message: string }> = {
  invalid: { status: 404, message: "This signing link is not valid." },
  voided: { status: 410, message: "The sender voided this document." },
  expired: { status: 410, message: "This document has expired." },
  completed: { status: 410, message: "You have already completed this document." },
  declined: { status: 410, message: "This document was declined." },
  revoked: { status: 410, message: "This link was replaced by a newer one. Use the latest email." },
  link_expired: { status: 410, message: "This signing link has expired. Ask the sender to resend it." },
};

export async function loadSignerContext(token: string) {
  const res = await resolveSigningToken(token);
  if ("error" in res && res.error) {
    const e = ERROR_MESSAGES[res.error];
    throw new HttpError(e.status, e.message, res.error);
  }
  const { recipient, envelope, tokenRow } = res as Exclude<typeof res, { error: string }>;
  const jar = await cookies();
  let session = decodeSignerSession(jar.get(signerCookieName(recipient.id))?.value, recipient.id);
  // Embedded links (minted by an authenticated API caller) carry the identity assertion themselves, so they
  // work inside third-party iframes where cookies may be blocked. They are short-lived (15 min).
  // In-person links are minted by the signed-in host, who attests they checked the signer's identity.
  const embedded = tokenRow.purpose === "embed";
  const inPerson = tokenRow.purpose === "in_person";
  if (embedded || inPerson) {
    session = { r: recipient.id, ac: 1, v: 1, m: embedded ? "api" : "in_person", ra: session?.ra, exp: Math.floor(tokenRow.expiresAt.getTime() / 1000) };
  }
  return { recipient, envelope, session, jar, embedded, inPerson, tokenPurpose: tokenRow.purpose };
}

export type SignerContext = Awaited<ReturnType<typeof loadSignerContext>>;

export async function writeSignerSession(recipientId: string, s: Omit<SignerSession, "exp" | "r"> & { exp?: number; r?: string }) {
  const { ac, v, m, ra } = s;
  const jar = await cookies();
  jar.set(signerCookieName(recipientId), encodeSignerSession({ r: recipientId, ac, v, m, ra }), signerCookieOptions);
}

/** Throws unless this browser passed the access code (when set) and identity verification. */
export function requireVerified(c: SignerContext) {
  if (c.recipient.accessCodeHash && !c.session?.ac) throw new HttpError(401, "Enter the access code first.", "access_code_required");
  if (!c.session?.v) throw new HttpError(401, "Verify your identity first.", "verification_required");
}

export function requireConsent(c: SignerContext) {
  requireVerified(c);
  if (!c.recipient.consentedAt) throw new HttpError(403, "Accept the electronic signature disclosure first.", "consent_required");
}
