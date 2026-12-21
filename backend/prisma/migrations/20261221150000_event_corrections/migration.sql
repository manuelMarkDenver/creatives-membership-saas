-- Hours corrections (web only, owners and managers). Original Event rows are never changed:
-- a correction (ADD / CHANGE / CANCEL) is stored on top and applied when Hours is computed.
-- Nothing is backfilled.

-- CreateEnum
CREATE TYPE "public"."EventCorrectionAction" AS ENUM ('ADD', 'CHANGE', 'CANCEL');

-- CreateEnum
CREATE TYPE "public"."EventCorrectionKind" AS ENUM ('TAP', 'ACTIVITY_START', 'ACTIVITY_END');

-- CreateTable
CREATE TABLE "public"."EventCorrection" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "memberId" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "action" "public"."EventCorrectionAction" NOT NULL,
    "kind" "public"."EventCorrectionKind" NOT NULL,
    "targetEventId" TEXT,
    "targetCorrectionId" TEXT,
    "activityId" TEXT,
    "oldAt" TIMESTAMP(3),
    "newAt" TIMESTAMP(3),
    "reason" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EventCorrection_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "EventCorrection_tenantId_date_idx" ON "public"."EventCorrection"("tenantId", "date");

-- CreateIndex
CREATE INDEX "EventCorrection_targetEventId_idx" ON "public"."EventCorrection"("targetEventId");

-- CreateIndex
CREATE INDEX "EventCorrection_targetCorrectionId_idx" ON "public"."EventCorrection"("targetCorrectionId");

-- AddForeignKey
ALTER TABLE "public"."EventCorrection" ADD CONSTRAINT "EventCorrection_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "public"."Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."EventCorrection" ADD CONSTRAINT "EventCorrection_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "public"."Branch"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."EventCorrection" ADD CONSTRAINT "EventCorrection_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "public"."User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."EventCorrection" ADD CONSTRAINT "EventCorrection_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "public"."User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."EventCorrection" ADD CONSTRAINT "EventCorrection_targetEventId_fkey" FOREIGN KEY ("targetEventId") REFERENCES "public"."Event"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."EventCorrection" ADD CONSTRAINT "EventCorrection_targetCorrectionId_fkey" FOREIGN KEY ("targetCorrectionId") REFERENCES "public"."EventCorrection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

