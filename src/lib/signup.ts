import { prisma } from "@/lib/db";
import { env } from "@/lib/env";
import { resolveInvitation } from "@/lib/invitations";
import { decideSignup, parseDomainList, resolveSignupMode, type SignupDecision, type SignupMode } from "@/lib/signup-policy";

export function signupMode(): SignupMode {
  return resolveSignupMode(env());
}

async function hasPendingInvitation(email: string) {
  const n = await prisma.invitation.count({
    where: { email: email.trim().toLowerCase(), acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
  });
  return n > 0;
}

/** Server-side decision for one sign-up attempt (email or Google). */
export async function checkSignup(email: string): Promise<SignupDecision> {
  const e = env();
  const mode = signupMode();
  if (mode === "open") return { allowed: true, reason: "open" };
  const [userCount, pending] = await Promise.all([e.ADMIN_BOOTSTRAP_EMAIL ? prisma.user.count() : Promise.resolve(1), hasPendingInvitation(email)]);
  return decideSignup({
    mode,
    email,
    allowedDomains: parseDomainList(e.SIGNUP_ALLOWED_DOMAINS),
    bootstrapEmail: e.ADMIN_BOOTSTRAP_EMAIL,
    userCount,
    hasPendingInvitation: pending,
  });
}

export interface SignupPageState {
  /** Whether the sign-up form (and Google sign-up) is shown at all. */
  showForm: boolean;
  mode: SignupMode;
  /** The invited address, locked in the form, when arriving from a valid invitation link. */
  invitedEmail?: string;
  note?: string;
}

/**
 * What the sign-up page shows. The form is hidden when no sign-up could succeed: invite mode without a valid
 * invitation link, unless the server is empty and a bootstrap address is configured.
 */
export async function signupPageState(next: string | null): Promise<SignupPageState> {
  const e = env();
  const mode = signupMode();
  const m = next?.match(/^\/invite\/([A-Za-z0-9_-]{20,100})$/);
  if (m) {
    const r = await resolveInvitation(m[1]);
    if (r?.state === "pending") return { showForm: true, mode, invitedEmail: r.inv.email, note: `You were invited to ${r.inv.org.name}.` };
  }
  if (mode === "open") return { showForm: true, mode };
  if (mode === "domains") {
    return { showForm: true, mode, note: `Use your ${parseDomainList(e.SIGNUP_ALLOWED_DOMAINS).map((d) => "@" + d).join(" or ")} address.` };
  }
  if (e.ADMIN_BOOTSTRAP_EMAIL && (await prisma.user.count()) === 0) {
    return { showForm: true, mode, note: "This server has no accounts yet. Only the configured administrator address can create the first one." };
  }
  return { showForm: false, mode };
}
