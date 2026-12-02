/**
 * Who may create an account (pure, unit tested). Enforced server-side in the Better Auth `user.create.before`
 * hook, which covers email/password and Google sign-up alike.
 *
 *  - open:    anyone.
 *  - domains: addresses on SIGNUP_ALLOWED_DOMAINS (exact domain match, case-insensitive).
 *  - invite:  nobody, except the cases below.
 * In every mode, an address with a pending invitation may sign up (so the invitation can be accepted), and
 * ADMIN_BOOTSTRAP_EMAIL may create the very first account on an empty server.
 */
export type SignupMode = "open" | "domains" | "invite";

export function resolveSignupMode(e: { SIGNUP_MODE?: SignupMode; NODE_ENV: string }): SignupMode {
  return e.SIGNUP_MODE ?? (e.NODE_ENV === "production" ? "invite" : "open");
}

export function parseDomainList(raw: string): string[] {
  return [...new Set(raw.split(",").map((d) => d.trim().toLowerCase().replace(/^@/, "")).filter(Boolean))];
}

export function emailDomain(email: string): string {
  const at = email.lastIndexOf("@");
  return at < 0 ? "" : email.slice(at + 1).trim().toLowerCase();
}

export interface SignupFacts {
  mode: SignupMode;
  email: string;
  allowedDomains: string[];
  bootstrapEmail: string;
  /** Accounts that already exist (only consulted for the bootstrap rule). */
  userCount: number;
  hasPendingInvitation: boolean;
}

export type SignupDecision =
  | { allowed: true; reason: "open" | "domain" | "invitation" | "bootstrap" }
  | { allowed: false; message: string };

export const INVITE_ONLY_MESSAGE = "Accounts on this Xeal server are by invitation. Ask your administrator to invite you.";

export function decideSignup(f: SignupFacts): SignupDecision {
  const email = f.email.trim().toLowerCase();
  if (f.mode === "open") return { allowed: true, reason: "open" };
  if (f.hasPendingInvitation) return { allowed: true, reason: "invitation" };
  if (f.bootstrapEmail && f.userCount === 0 && email === f.bootstrapEmail.trim().toLowerCase()) return { allowed: true, reason: "bootstrap" };
  if (f.mode === "domains" && f.allowedDomains.includes(emailDomain(email))) return { allowed: true, reason: "domain" };
  if (f.mode === "domains") {
    return { allowed: false, message: `Sign-up is limited to ${f.allowedDomains.map((d) => "@" + d).join(", ")} addresses. Ask your administrator for an invitation.` };
  }
  return { allowed: false, message: INVITE_ONLY_MESSAGE };
}
