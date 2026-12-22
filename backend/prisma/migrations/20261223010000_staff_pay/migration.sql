-- Staff pay (add-on): pay periods, rates and approved records. New tables only, nothing existing changes.
-- Records keep names and plain person ids, no foreign key to User, so they outlive an account.

-- CreateEnum
CREATE TYPE "public"."PaySchedule" AS ENUM ('TWICE_A_MONTH', 'WEEKLY', 'TWO_WEEKS', 'MONTHLY', 'OWN_DATES');

-- CreateEnum
CREATE TYPE "public"."PayUnit" AS ENUM ('HOUR', 'DAY');

-- CreateEnum
CREATE TYPE "public"."PayRecordStatus" AS ENUM ('APPROVED', 'REOPENED');

-- CreateTable
CREATE TABLE "public"."PaySettings" (
    "tenantId" TEXT NOT NULL,
    "schedule" "public"."PaySchedule" NOT NULL DEFAULT 'TWICE_A_MONTH',
    "firstDay" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PaySettings_pkey" PRIMARY KEY ("tenantId")
);

-- CreateTable
CREATE TABLE "public"."PayRate" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "memberId" TEXT NOT NULL,
    "unit" "public"."PayUnit" NOT NULL,
    "centavos" INTEGER NOT NULL,
    "startsOn" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PayRate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."PayAcceptedDay" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "memberId" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "paidSeconds" INTEGER NOT NULL,
    "acceptedByName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PayAcceptedDay_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."PayRecord" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "from" TEXT NOT NULL,
    "to" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "status" "public"."PayRecordStatus" NOT NULL DEFAULT 'APPROVED',
    "approvedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "approvedById" TEXT NOT NULL,
    "approvedByName" TEXT NOT NULL,
    "reopenedAt" TIMESTAMP(3),
    "reopenedById" TEXT,
    "reopenedByName" TEXT,
    "reopenReason" TEXT,

    CONSTRAINT "PayRecord_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."PayRecordLine" (
    "id" TEXT NOT NULL,
    "recordId" TEXT NOT NULL,
    "memberId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "nickname" TEXT,
    "daysWorked" INTEGER NOT NULL,
    "paidSeconds" INTEGER NOT NULL,
    "grossCentavos" INTEGER,
    "daysWithoutRate" INTEGER NOT NULL,
    "rates" JSONB NOT NULL,
    "days" JSONB NOT NULL,

    CONSTRAINT "PayRecordLine_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PayRate_tenantId_memberId_startsOn_key" ON "public"."PayRate"("tenantId", "memberId", "startsOn");

-- CreateIndex
CREATE UNIQUE INDEX "PayAcceptedDay_tenantId_memberId_date_key" ON "public"."PayAcceptedDay"("tenantId", "memberId", "date");

-- CreateIndex
CREATE INDEX "PayRecord_tenantId_status_idx" ON "public"."PayRecord"("tenantId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "PayRecord_tenantId_from_to_version_key" ON "public"."PayRecord"("tenantId", "from", "to", "version");

-- CreateIndex
CREATE INDEX "PayRecordLine_memberId_idx" ON "public"."PayRecordLine"("memberId");

-- CreateIndex
CREATE UNIQUE INDEX "PayRecordLine_recordId_memberId_key" ON "public"."PayRecordLine"("recordId", "memberId");

-- AddForeignKey
ALTER TABLE "public"."PaySettings" ADD CONSTRAINT "PaySettings_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "public"."Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."PayRate" ADD CONSTRAINT "PayRate_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "public"."Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."PayAcceptedDay" ADD CONSTRAINT "PayAcceptedDay_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "public"."Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."PayRecord" ADD CONSTRAINT "PayRecord_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "public"."Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."PayRecordLine" ADD CONSTRAINT "PayRecordLine_recordId_fkey" FOREIGN KEY ("recordId") REFERENCES "public"."PayRecord"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

