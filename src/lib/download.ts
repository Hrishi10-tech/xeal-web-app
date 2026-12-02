import { prisma } from "@/lib/db";
import { hashToken } from "@/lib/crypto";

/**
 * Resolves a link that may download the sealed PDF:
 *  - `download` tokens (emailed when the PDF was too large to attach), until they expire;
 *  - a signer's own signing token, after the envelope completed, if it was revoked by their own
 *    signature (not by a reassignment), so the "done" screen can offer the signed copy.
 */
export async function resolveDownloadToken(token: string) {
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) return null;
  const row = await prisma.signingToken.findUnique({
    where: { tokenHash: hashToken(token) },
    include: { recipient: { include: { envelope: true } } },
  });
  if (!row) return null;
  const r = row.recipient;
  const e = r.envelope;
  if (e.status !== "COMPLETED" || !e.sealedKey) return null;
  if (row.purpose === "download") return row.expiresAt > new Date() ? { recipient: r, envelope: e } : null;
  if (row.purpose === "sign" || row.purpose === "embed" || row.purpose === "in_person") {
    if (r.status !== "COMPLETED" || !r.completedAt) return null;
    if (row.revokedAt && row.revokedAt < r.completedAt) return null; // revoked by reassignment, not by signing
    const graceExpiry = new Date(Math.max(row.expiresAt.getTime(), r.completedAt.getTime() + 30 * 86400_000));
    return graceExpiry > new Date() ? { recipient: r, envelope: e } : null;
  }
  return null;
}
