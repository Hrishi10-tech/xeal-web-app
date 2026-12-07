/**
 * Invitation rules (pure, unit tested). Shared by the emailed-link flow (/invite/[token]) and the dashboard
 * banner, so both accept and refuse in exactly the same cases.
 */
export type InvitationState = "pending" | "accepted" | "revoked" | "expired";

export function invitationState(inv: { acceptedAt: Date | null; revokedAt: Date | null; expiresAt: Date }, now = new Date()): InvitationState {
  if (inv.revokedAt) return "revoked";
  if (inv.acceptedAt) return "accepted";
  if (inv.expiresAt < now) return "expired";
  return "pending";
}

export type AcceptRefusal = { status: 403 | 410; message: string; code: string };

/**
 * Why a signed-in user may not accept an invitation, or null when they may. The address must match the invited
 * one exactly (case-insensitive) and be confirmed: Google sign-ins arrive confirmed, email sign-ups confirm from
 * the link Xeal emails them.
 */
export function acceptRefusal(
  inv: { email: string; acceptedAt: Date | null; revokedAt: Date | null; expiresAt: Date },
  user: { email: string; emailVerified: boolean },
  now = new Date(),
): AcceptRefusal | null {
  if (invitationState(inv, now) !== "pending") return { status: 410, message: "This invitation is no longer valid. Ask for a new one.", code: "invite_invalid" };
  if (user.email.trim().toLowerCase() !== inv.email.trim().toLowerCase()) {
    return { status: 403, message: `This invitation was sent to ${inv.email}. Sign in with that address.`, code: "invite_wrong_user" };
  }
  if (!user.emailVerified) return { status: 403, message: "Confirm your email address before joining an organization.", code: "email_unverified" };
  return null;
}
