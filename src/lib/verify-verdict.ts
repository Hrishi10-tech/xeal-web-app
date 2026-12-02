/**
 * Verify-page verdict (pure, unit tested).
 *
 *  authentic        file bytes match a sealed envelope on record AND its seal is cryptographically valid,
 *                   covers the whole file, and was made by the certificate recorded for that envelope
 *                   (or one in SEAL_TRUSTED_FINGERPRINTS).
 *  valid_seal_no_record  a valid, whole-file seal from a trusted Xeal certificate, but no envelope on record
 *                   with these exact bytes (e.g. another Xeal deployment or a restored backup).
 *  tampered         the file carries a seal that no longer matches its bytes, or bytes were appended.
 *  authentic_unsealed  bytes match a record but the file carries no seal at all (legacy, never for sealed files).
 *  unknown          everything else.
 */
export type Verdict = "authentic" | "valid_seal_no_record" | "tampered" | "authentic_unsealed" | "unknown";

export interface VerdictInput {
  record: { sealCertFingerprint: string | null } | null;
  seal: { hasSeal: boolean; signatureValid: boolean; coversWholeFile: boolean; signerFingerprint: string | null };
  /** Fingerprints accepted in addition to the record's: the current certificate + SEAL_TRUSTED_FINGERPRINTS */
  trustedFingerprints: string[];
}

export function verdictFor({ record, seal, trustedFingerprints }: VerdictInput): { verdict: Verdict; sealedByXeal: boolean } {
  const fp = seal.signerFingerprint?.toLowerCase() ?? null;
  const trusted = new Set(trustedFingerprints.map((f) => f.toLowerCase().replace(/[^0-9a-f]/g, "")).filter(Boolean));
  const recordFp = record?.sealCertFingerprint?.toLowerCase() ?? null;
  const sealIntact = seal.hasSeal && seal.signatureValid && seal.coversWholeFile;
  const sealedByXeal = Boolean(fp && (fp === recordFp || trusted.has(fp)));

  if (seal.hasSeal && !sealIntact) return { verdict: "tampered", sealedByXeal };
  if (record) {
    if (!seal.hasSeal) return { verdict: "authentic_unsealed", sealedByXeal: false };
    // Bytes are identical to what we sealed, so the embedded certificate must be the one we recorded.
    if (recordFp ? fp === recordFp : sealedByXeal) return { verdict: "authentic", sealedByXeal: true };
    return { verdict: "unknown", sealedByXeal };
  }
  if (sealIntact && sealedByXeal) return { verdict: "valid_seal_no_record", sealedByXeal };
  return { verdict: "unknown", sealedByXeal };
}

export function parseFingerprintList(raw: string): string[] {
  return raw
    .split(/[,\s]+/)
    .map((s) => s.trim().toLowerCase().replace(/:/g, ""))
    .filter((s) => /^[0-9a-f]{64}$/.test(s));
}
