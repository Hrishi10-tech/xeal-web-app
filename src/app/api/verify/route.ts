import { route, json, enforceRateLimit, clientIp } from "@/lib/http";
import { readMultipartFile } from "@/lib/upload";
import { sha256Hex } from "@/lib/crypto";
import { prisma } from "@/lib/db";
import { verifyPdfSeal, readP12, certFingerprint, loadSealConfigFromEnv } from "@/lib/pdf/seal";
import { env } from "@/lib/env";
import { verifyEnvelopeChain } from "@/lib/audit";
import { verdictFor, parseFingerprintList } from "@/lib/verify-verdict";

/**
 * Public verification. Upload a PDF; we report whether its hash matches a sealed envelope on record and
 * whether its embedded seal is intact and was made by the certificate recorded for that envelope (or a
 * certificate listed in SEAL_TRUSTED_FINGERPRINTS). The file is not stored. Discloses minimal metadata only.
 */
export const POST = route(async (req) => {
  await enforceRateLimit(`verify:${clientIp(req)}`, 30, 600);
  const { file } = await readMultipartFile(req, "file", ["pdf"]);
  const sha256 = sha256Hex(file.buf);
  const seal = verifyPdfSeal(file.buf);
  const trusted = parseFingerprintList(env().SEAL_TRUSTED_FINGERPRINTS);
  try {
    const cfg = loadSealConfigFromEnv(env());
    trusted.push(certFingerprint(readP12(cfg.p12, cfg.passphrase).cert));
  } catch {
    /* no current certificate configured */
  }
  const envelope = await prisma.envelope.findUnique({
    where: { sealedSha256: sha256 },
    include: { recipients: { select: { role: true, status: true } }, org: { select: { name: true } } },
  });
  const chain = envelope ? await verifyEnvelopeChain(envelope.id) : null;
  const { verdict, sealedByXeal } = verdictFor({
    record: envelope ? { sealCertFingerprint: envelope.sealCertFingerprint } : null,
    seal: { hasSeal: seal.hasSeal, signatureValid: seal.signatureValid, coversWholeFile: seal.coversWholeFile, signerFingerprint: seal.signer?.fingerprint ?? null },
    trustedFingerprints: trusted,
  });
  return json({
    sha256,
    verdict,
    record: envelope
      ? {
          envelopeId: envelope.id,
          title: envelope.title,
          organization: envelope.org.name,
          completedAt: envelope.completedAt,
          signers: envelope.recipients.filter((r) => r.role !== "CC").length,
          auditChainValid: chain?.valid ?? false,
          auditEvents: chain?.count ?? 0,
        }
      : null,
    seal: { ...seal, sealedByXeal, sealedByThisInstance: sealedByXeal },
  });
});
