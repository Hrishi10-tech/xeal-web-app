import { prisma } from "@/lib/db";
import { hashToken } from "@/lib/crypto";
import { queueEmail, dispatch } from "@/lib/email/outbox";
import type { OrgRole } from "@/generated/prisma/client";
import { HttpError } from "@/lib/http";
import { acceptRefusal, invitationState } from "@/lib/invitation-policy";

export const INVITE_TTL_DAYS = 7;

/**
 * Creates (or refreshes) a pending invitation and queues the email. The response never reveals whether the
 * address already has a Xeal account.
 */
export async function inviteMember(orgId: string, email: string, role: OrgRole, inviter: { id: string; name: string }) {
  const normalized = email.trim().toLowerCase();
  const expiresAt = new Date(Date.now() + INVITE_TTL_DAYS * 86400_000);
  const { id, deliveryId } = await prisma.$transaction(async (tx) => {
    const existing = await tx.invitation.findFirst({ where: { orgId, email: normalized, acceptedAt: null, revokedAt: null } });
    const inv = existing
      ? await tx.invitation.update({ where: { id: existing.id }, data: { role, expiresAt, invitedById: inviter.id } })
      : await tx.invitation.create({ data: { orgId, email: normalized, role, invitedById: inviter.id, expiresAt } });
    // The token is minted by the worker at send time, so it is never stored in plaintext.
    const d = await queueEmail(tx, { orgId, toEmail: normalized, type: "invite", payload: { invitationId: inv.id, inviter: inviter.name } });
    return { id: inv.id, deliveryId: d };
  });
  await dispatch([deliveryId]);
  return id;
}

export async function resolveInvitation(token: string) {
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) return null;
  const inv = await prisma.invitation.findUnique({ where: { tokenHash: hashToken(token, "invite") }, include: { org: { select: { id: true, name: true } } } });
  if (!inv) return null;
  return { inv, state: invitationState(inv) };
}

type Invitee = { id: string; email: string; emailVerified: boolean };

/**
 * Adds the signed-in user to the invitation's workspace. Used by the emailed link and by the dashboard banner.
 * Throws HttpError when the invitation is not theirs, not confirmed, or no longer pending.
 */
export async function acceptInvitation(invitationId: string, user: Invitee, opts: { ownOnly?: boolean } = {}) {
  const inv = await prisma.invitation.findUnique({ where: { id: invitationId } });
  // ownOnly (banner, looked up by id): someone else's invitation looks exactly like a missing one.
  if (!inv || (opts.ownOnly && inv.email !== user.email.trim().toLowerCase())) {
    throw new HttpError(410, "This invitation is no longer valid. Ask for a new one.", "invite_invalid");
  }
  const refusal = acceptRefusal(inv, user);
  if (refusal) throw new HttpError(refusal.status, refusal.message, refusal.code);
  await prisma.$transaction(async (tx) => {
    const claimed = await tx.invitation.updateMany({ where: { id: inv.id, acceptedAt: null, revokedAt: null }, data: { acceptedAt: new Date(), tokenHash: null } });
    if (claimed.count === 0) throw new HttpError(410, "This invitation was already used.", "invite_invalid");
    const existing = await tx.membership.findUnique({ where: { orgId_userId: { orgId: inv.orgId, userId: user.id } } });
    if (!existing) await tx.membership.create({ data: { orgId: inv.orgId, userId: user.id, role: inv.role } });
  });
  return { orgId: inv.orgId };
}

/** The invitee turns an invitation down. It ends like a revoked one: the link stops working and the banner goes. */
export async function declineInvitation(invitationId: string, user: Invitee) {
  const inv = await prisma.invitation.findUnique({ where: { id: invitationId } });
  // Someone else's invitation looks exactly like a missing one.
  if (!inv || inv.email !== user.email.trim().toLowerCase() || invitationState(inv) !== "pending") {
    throw new HttpError(410, "This invitation is no longer valid.", "invite_invalid");
  }
  await prisma.invitation.updateMany({ where: { id: inv.id, acceptedAt: null, revokedAt: null }, data: { revokedAt: new Date(), tokenHash: null } });
}

/** Pending invitations addressed to this user, for workspaces they are not already in (dashboard banner). */
export async function pendingInvitationsFor(user: { id: string; email: string }) {
  const invitations = await prisma.invitation.findMany({
    where: {
      email: user.email.trim().toLowerCase(),
      acceptedAt: null,
      revokedAt: null,
      expiresAt: { gt: new Date() },
      org: { memberships: { none: { userId: user.id } } },
    },
    include: { org: { select: { name: true } } },
    orderBy: { createdAt: "desc" },
    take: 5,
  });
  const inviters = await prisma.user.findMany({ where: { id: { in: invitations.map((i) => i.invitedById) } }, select: { id: true, name: true } });
  const names = new Map(inviters.map((u) => [u.id, u.name]));
  return invitations.map((i) => ({ id: i.id, orgName: i.org.name, role: i.role, invitedBy: names.get(i.invitedById) ?? null }));
}
