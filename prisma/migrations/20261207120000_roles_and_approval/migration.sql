-- Roles: Owner merges into Admin, Manager is added. Super Admin is a server setting, not a stored role.
ALTER TYPE "OrgRole" RENAME TO "OrgRole_old";
CREATE TYPE "OrgRole" AS ENUM ('ADMIN', 'MANAGER', 'MEMBER');

ALTER TABLE "Membership" ALTER COLUMN "role" DROP DEFAULT;
ALTER TABLE "Membership" ALTER COLUMN "role" TYPE "OrgRole"
  USING (CASE WHEN "role"::text = 'OWNER' THEN 'ADMIN' ELSE "role"::text END)::"OrgRole";
ALTER TABLE "Membership" ALTER COLUMN "role" SET DEFAULT 'MEMBER';

ALTER TABLE "Invitation" ALTER COLUMN "role" DROP DEFAULT;
ALTER TABLE "Invitation" ALTER COLUMN "role" TYPE "OrgRole"
  USING (CASE WHEN "role"::text = 'OWNER' THEN 'ADMIN' ELSE "role"::text END)::"OrgRole";
ALTER TABLE "Invitation" ALTER COLUMN "role" SET DEFAULT 'MEMBER';

DROP TYPE "OrgRole_old";

-- Approval before sending.
ALTER TYPE "EnvelopeStatus" ADD VALUE IF NOT EXISTS 'AWAITING_APPROVAL' BEFORE 'SENT';

ALTER TABLE "Org" ADD COLUMN "approvalRequired" BOOLEAN NOT NULL DEFAULT true;
-- Existing organizations start with approval off, so their Members are not suddenly blocked.
UPDATE "Org" SET "approvalRequired" = false;

ALTER TABLE "Envelope"
  ADD COLUMN "submittedAt" TIMESTAMPTZ(3),
  ADD COLUMN "approvedAt" TIMESTAMPTZ(3),
  ADD COLUMN "approvedById" TEXT,
  ADD COLUMN "rejectedAt" TIMESTAMPTZ(3),
  ADD COLUMN "rejectedById" TEXT,
  ADD COLUMN "rejectionReason" TEXT;

-- Service-wide log of Super Admin actions.
CREATE TABLE "PlatformAuditLog" (
    "id" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "actorEmail" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "orgId" TEXT,
    "targetId" TEXT,
    "detail" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PlatformAuditLog_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "PlatformAuditLog_createdAt_idx" ON "PlatformAuditLog"("createdAt");
CREATE INDEX "PlatformAuditLog_orgId_idx" ON "PlatformAuditLog"("orgId");
