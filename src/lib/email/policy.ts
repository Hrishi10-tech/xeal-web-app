/** Pure email delivery policy (no I/O) so it can be unit tested. */

export const EMAIL_TYPES = [
  "sign_request",
  "reminder",
  "cc_notice",
  "otp",
  "completed",
  "declined",
  "voided",
  "expired",
  "sender_update",
  "invite",
  "verify_email",
  "password_reset",
  "test",
] as const;
export type EmailType = (typeof EMAIL_TYPES)[number];

/** Emails rendered and sent inside the request (their content holds a secret we never persist). */
export const SYNCHRONOUS_TYPES: ReadonlySet<EmailType> = new Set(["otp", "verify_email", "password_reset"]);

/** Exponential backoff for attempt n (1-based): base, 4×base, 16×base… capped at 1 hour. */
export function backoffSeconds(attempt: number, baseSeconds: number): number {
  return Math.min(3600, baseSeconds * 4 ** Math.max(0, attempt - 1));
}

export type FailureOutcome = { kind: "retry"; delaySeconds: number } | { kind: "failed" };

export function afterFailure(attemptsSoFar: number, maxAttempts: number, baseSeconds: number): FailureOutcome {
  if (attemptsSoFar >= maxAttempts) return { kind: "failed" };
  return { kind: "retry", delaySeconds: backoffSeconds(attemptsSoFar, baseSeconds) };
}

export interface SweepCandidate {
  status: "QUEUED" | "SENT" | "FAILED" | "CANCELLED";
  queuedAt: Date;
  nextAttemptAt: Date | null;
  lockedUntil: Date | null;
}

/**
 * A QUEUED delivery is re-enqueued by the sweeper when its due time (next attempt, or queue time) is more
 * than `graceMs` in the past and nobody holds its lease. Anything else is left alone.
 */
export function isSweepable(d: SweepCandidate, now: Date, graceMs = 120_000): boolean {
  if (d.status !== "QUEUED") return false;
  if (d.lockedUntil && d.lockedUntil > now) return false;
  const due = d.nextAttemptAt ?? d.queuedAt;
  return now.getTime() - due.getTime() > graceMs;
}

/**
 * Whether a manual Retry may reset a delivery. FAILED: yes. QUEUED: only when no worker holds a live lease,
 * because a leased row may be mid-send and resetting it would let a second worker claim and send it again.
 * SENT and CANCELLED: never.
 */
export function canRetry(d: Pick<SweepCandidate, "status" | "lockedUntil">, now: Date): boolean {
  if (d.status === "FAILED") return true;
  return d.status === "QUEUED" && (!d.lockedUntil || d.lockedUntil <= now);
}

/** Whether a delivery may be claimed for sending right now. SENT/FAILED/CANCELLED are final. */
export function canClaim(d: Pick<SweepCandidate, "status" | "lockedUntil">, now: Date): boolean {
  return d.status === "QUEUED" && (!d.lockedUntil || d.lockedUntil <= now);
}
