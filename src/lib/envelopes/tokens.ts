import { prisma } from "@/lib/db";
import { env, appUrl } from "@/lib/env";
import { hashToken, randomToken } from "@/lib/crypto";
import type { Prisma } from "@/generated/prisma/client";

export const DOWNLOAD_TOKEN_TTL_DAYS = 30;

export async function mintSigningToken(recipientId: string, expiresAt: Date | null) {
  const token = randomToken(32);
  const exp = expiresAt ?? new Date(Date.now() + env().SIGNING_TOKEN_TTL_DAYS * 86400_000);
  await prisma.signingToken.create({ data: { recipientId, tokenHash: hashToken(token), expiresAt: exp, purpose: "sign" } });
  return { token, url: appUrl(`/s/${token}`) };
}

/**
 * Mints a signing link only if the envelope and recipient are still in flight, under a row lock on the
 * envelope. Void/expire/decline update the same row, so a link can never be minted after they commit.
 */
export async function mintSigningTokenIfActive(recipientId: string) {
  return prisma.$transaction(async (tx) => {
    const r = await tx.recipient.findUnique({ where: { id: recipientId }, select: { envelopeId: true, status: true } });
    if (!r || !["SENT", "VIEWED"].includes(r.status)) return null;
    const rows = await tx.$queryRaw<{ status: string; expiresAt: Date | null }[]>`
      SELECT "status", "expiresAt" FROM "Envelope" WHERE "id" = ${r.envelopeId} FOR UPDATE`;
    const e = rows[0];
    if (!e || !["SENT", "VIEWED", "PARTIALLY_SIGNED"].includes(e.status)) return null;
    if (e.expiresAt && e.expiresAt < new Date()) return null;
    const token = randomToken(32);
    const exp = e.expiresAt ?? new Date(Date.now() + env().SIGNING_TOKEN_TTL_DAYS * 86400_000);
    await tx.signingToken.create({ data: { recipientId, tokenHash: hashToken(token), expiresAt: exp, purpose: "sign" } });
    return { token, url: appUrl(`/s/${token}`) };
  });
}

/** Read-only link to the sealed PDF for a signer or CC (they have no account). 30 days. */
export async function mintDownloadToken(recipientId: string) {
  const token = randomToken(32);
  await prisma.signingToken.create({
    data: { recipientId, tokenHash: hashToken(token), purpose: "download", expiresAt: new Date(Date.now() + DOWNLOAD_TOKEN_TTL_DAYS * 86400_000) },
  });
  return { token, url: appUrl(`/d/${token}`) };
}

export async function revokeTokens(recipientIds: string[], tx: Prisma.TransactionClient | typeof prisma = prisma) {
  if (!recipientIds.length) return;
  // Download links survive: they only ever expose the final sealed PDF to the person it was sent to.
  await tx.signingToken.updateMany({ where: { recipientId: { in: recipientIds }, revokedAt: null, purpose: { not: "download" } }, data: { revokedAt: new Date() } });
}
