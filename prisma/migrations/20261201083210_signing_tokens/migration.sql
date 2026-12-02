/*
  Warnings:

  - You are about to drop the column `tokenExpiresAt` on the `Recipient` table. All the data in the column will be lost.
  - You are about to drop the column `tokenHash` on the `Recipient` table. All the data in the column will be lost.

*/
-- DropIndex
DROP INDEX "Recipient_tokenHash_key";

-- AlterTable
ALTER TABLE "Recipient" DROP COLUMN "tokenExpiresAt",
DROP COLUMN "tokenHash";

-- CreateTable
CREATE TABLE "SigningToken" (
    "id" TEXT NOT NULL,
    "recipientId" TEXT NOT NULL,
    "purpose" TEXT NOT NULL DEFAULT 'sign',
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "revokedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SigningToken_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SigningToken_tokenHash_key" ON "SigningToken"("tokenHash");

-- CreateIndex
CREATE INDEX "SigningToken_recipientId_idx" ON "SigningToken"("recipientId");

-- AddForeignKey
ALTER TABLE "SigningToken" ADD CONSTRAINT "SigningToken_recipientId_fkey" FOREIGN KEY ("recipientId") REFERENCES "Recipient"("id") ON DELETE CASCADE ON UPDATE CASCADE;
