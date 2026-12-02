import { createHash, createHmac, randomBytes, scryptSync, timingSafeEqual, randomInt } from "node:crypto";

export function sha256Hex(data: Buffer | Uint8Array | string): string {
  return createHash("sha256").update(data).digest("hex");
}

/** URL-safe random token with `bytes` bytes of entropy. */
export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}

/** Tokens are stored hashed. SHA-256 is appropriate for high-entropy random tokens. */
export function hashToken(token: string, purpose = "sign"): string {
  return sha256Hex(`xeal:${purpose}:${token}`);
}

export function hmacHex(secret: string, data: string): string {
  return createHmac("sha256", secret).update(data).digest("hex");
}

export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

/** scrypt hash for low-entropy secrets (access codes, OTPs). Format: salt$hash */
export function hashSecret(secret: string): string {
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(secret, salt, 32).toString("hex");
  return `${salt}$${hash}`;
}

export function verifySecret(secret: string, stored: string | null | undefined): boolean {
  if (!stored) return false;
  const [salt, hash] = stored.split("$");
  if (!salt || !hash) return false;
  const candidate = scryptSync(secret, salt, 32).toString("hex");
  return safeEqual(candidate, hash);
}

export function numericOtp(digits = 6): string {
  let s = "";
  for (let i = 0; i < digits; i++) s += randomInt(0, 10).toString();
  return s;
}
