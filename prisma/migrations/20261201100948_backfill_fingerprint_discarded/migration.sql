-- Backfill the sealing certificate fingerprint from the document.sealed audit event.
UPDATE "Envelope" e
SET "sealCertFingerprint" = sub.fp
FROM (
  SELECT DISTINCT ON (a."envelopeId") a."envelopeId", a.data->>'certificateFingerprint' AS fp
  FROM "AuditEvent" a
  WHERE a.type = 'document.sealed' AND a.data ? 'certificateFingerprint'
  ORDER BY a."envelopeId", a.seq DESC
) sub
WHERE e.id = sub."envelopeId" AND e."sealCertFingerprint" IS NULL AND e."sealedKey" IS NOT NULL;

-- Drafts discarded before this release were stored as VOIDED; make them hidden drafts instead.
UPDATE "Envelope"
SET "discardedAt" = COALESCE("voidedAt", "updatedAt"), "status" = 'DRAFT', "voidedAt" = NULL, "voidReason" = NULL
WHERE "status" = 'VOIDED' AND "voidReason" = 'Draft discarded' AND "sentAt" IS NULL AND "discardedAt" IS NULL;
