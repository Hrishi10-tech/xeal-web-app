import { prisma } from "@/lib/db";
import { hashToken } from "@/lib/crypto";
import { queueEmail, dispatch } from "@/lib/email/outbox";
import type { OrgRole } from "@/generated/prisma/client";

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
  if (inv.revokedAt) return { inv, state: "revoked" as const };
  if (inv.acceptedAt) return { inv, state: "accepted" as const };
  if (inv.expiresAt < new Date()) return { inv, state: "expired" as const };
  return { inv, state: "pending" as const };
}
