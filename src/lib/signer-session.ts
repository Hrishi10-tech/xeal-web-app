import { hmacHex, safeEqual } from "@/lib/crypto";
import { env } from "@/lib/env";

/**
 * Signer browser session: an HMAC-signed cookie scoped to one recipient. It records which identity
 * checks this browser has passed (access code, OTP / account). The signing link token alone is not
 * enough to act; the browser must also hold this cookie.
 */
export interface SignerSession {
  r: string; // recipient id
  ac?: 1; // access code passed
  v?: 1; // identity verified (OTP or account session)
  m?: "otp" | "account" | "sms" | "api" | "in_person"; // verification method
  ra?: number; // Part 11: last re-authentication (epoch seconds)
  exp: number; // epoch seconds
}

export const signerCookieName = (recipientId: string) => `xs_${recipientId}`;
const TTL_SECONDS = 60 * 60 * 2;

export function encodeSignerSession(s: Omit<SignerSession, "exp"> & { exp?: number }): string {
  const payload: SignerSession = { ...s, exp: s.exp ?? Math.floor(Date.now() / 1000) + TTL_SECONDS };
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${body}.${hmacHex(env().BETTER_AUTH_SECRET, `signer:${body}`)}`;
}

export function decodeSignerSession(raw: string | undefined, recipientId: string): SignerSession | null {
  if (!raw) return null;
  const [body, sig] = raw.split(".");
  if (!body || !sig) return null;
  if (!safeEqual(sig, hmacHex(env().BETTER_AUTH_SECRET, `signer:${body}`))) return null;
  try {
    const s = JSON.parse(Buffer.from(body, "base64url").toString()) as SignerSession;
    if (s.r !== recipientId) return null;
    if (s.exp < Math.floor(Date.now() / 1000)) return null;
    return s;
  } catch {
    return null;
  }
}

export const signerCookieOptions = {
  httpOnly: true,
  sameSite: "lax" as const,
  secure: process.env.NODE_ENV === "production",
  path: "/",
  maxAge: TTL_SECONDS,
};
