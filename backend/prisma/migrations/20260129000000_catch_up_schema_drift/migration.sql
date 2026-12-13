-- Catches the migration history up with schema changes made via prisma db push (Jan 24-29, 2026).
-- CreateEnum
CREATE TYPE "public"."DailyEntryStatus" AS ENUM ('RECORDED', 'VOIDED');

-- AlterEnum
ALTER TYPE "public"."AssignmentPurpose" ADD VALUE 'RECLAIM';

-- AlterEnum
ALTER TYPE "public"."CardType" ADD VALUE 'SUPER_ADMIN';

-- AlterEnum
ALTER TYPE "public"."MemberAuditAction" ADD VALUE 'CARD_ASSIGNMENT_FAILED';

-- AlterEnum
ALTER TYPE "public"."MembershipType" ADD VALUE 'CUSTOM';

-- AlterTable
ALTER TABLE "public"."Branch" ADD COLUMN     "dailyWalkInAmount" INTEGER NOT NULL DEFAULT 100;

-- AlterTable
ALTER TABLE "public"."Card" ADD COLUMN     "isReclaimPending" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL;

-- AlterTable
ALTER TABLE "public"."GymMemberProfile" ADD COLUMN     "externalMemberId" TEXT;

-- AlterTable
ALTER TABLE "public"."InventoryCard" ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL;

-- AlterTable
ALTER TABLE "public"."PendingMemberAssignment" ADD COLUMN     "expectedCardUid" TEXT;

-- CreateTable
CREATE TABLE "public"."DailyEntry" (
    "id" TEXT NOT NULL,
    "gymId" TEXT NOT NULL,
    "terminalId" TEXT,
    "cardUid" TEXT NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "amount" INTEGER NOT NULL,
    "status" "public"."DailyEntryStatus" NOT NULL DEFAULT 'RECORDED',
    "voidedAt" TIMESTAMP(3),
    "voidedByUserId" TEXT,
    "voidReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DailyEntry_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "DailyEntry_gymId_occurredAt_idx" ON "public"."DailyEntry"("gymId", "occurredAt");

-- CreateIndex
CREATE INDEX "DailyEntry_cardUid_occurredAt_idx" ON "public"."DailyEntry"("cardUid", "occurredAt");

-- CreateIndex
CREATE UNIQUE INDEX "GymMemberProfile_tenantId_externalMemberId_key" ON "public"."GymMemberProfile"("tenantId", "externalMemberId");

-- AddForeignKey
ALTER TABLE "public"."DailyEntry" ADD CONSTRAINT "DailyEntry_gymId_fkey" FOREIGN KEY ("gymId") REFERENCES "public"."Branch"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."DailyEntry" ADD CONSTRAINT "DailyEntry_terminalId_fkey" FOREIGN KEY ("terminalId") REFERENCES "public"."Terminal"("id") ON DELETE SET NULL ON UPDATE CASCADE;

