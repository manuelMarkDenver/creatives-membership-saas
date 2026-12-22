-- Final pay: a place's own benefits and deductions, amounts typed for a payday, and what a locked period keeps.
-- New tables and empty columns only; periods locked before this stay as they are.
-- CreateEnum
CREATE TYPE "public"."PayDirection" AS ENUM ('ADD', 'TAKE');

-- CreateEnum
CREATE TYPE "public"."PayTakes" AS ENUM ('EVERY', 'SPLIT', 'LAST');

-- AlterTable
ALTER TABLE "public"."PayRecord" ADD COLUMN     "detail" JSONB;

-- AlterTable
ALTER TABLE "public"."PayRecordLine" ADD COLUMN     "detail" JSONB;

-- CreateTable
CREATE TABLE "public"."PayBenefit" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "direction" "public"."PayDirection" NOT NULL,
    "official" TEXT,
    "takes" "public"."PayTakes" NOT NULL DEFAULT 'LAST',
    "forEveryone" BOOLEAN NOT NULL DEFAULT true,
    "countsAsPay" BOOLEAN NOT NULL DEFAULT true,
    "isOn" BOOLEAN NOT NULL DEFAULT true,
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PayBenefit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."PayBenefitRule" (
    "id" TEXT NOT NULL,
    "benefitId" TEXT NOT NULL,
    "startsIn" TEXT NOT NULL,
    "rule" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PayBenefitRule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."PayBenefitPerson" (
    "benefitId" TEXT NOT NULL,
    "memberId" TEXT NOT NULL,
    "on" BOOLEAN NOT NULL,

    CONSTRAINT "PayBenefitPerson_pkey" PRIMARY KEY ("benefitId","memberId")
);

-- CreateTable
CREATE TABLE "public"."PayAmount" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "memberId" TEXT NOT NULL,
    "from" TEXT NOT NULL,
    "to" TEXT NOT NULL,
    "what" TEXT NOT NULL,
    "employeeCentavos" INTEGER,
    "employerCentavos" INTEGER,
    "typedById" TEXT NOT NULL,
    "typedByName" TEXT NOT NULL,
    "typedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PayAmount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."PayPeriodChoice" (
    "tenantId" TEXT NOT NULL,
    "from" TEXT NOT NULL,
    "to" TEXT NOT NULL,
    "isLastOfMonth" BOOLEAN NOT NULL,

    CONSTRAINT "PayPeriodChoice_pkey" PRIMARY KEY ("tenantId","from","to")
);

-- CreateIndex
CREATE UNIQUE INDEX "PayBenefit_tenantId_official_key" ON "public"."PayBenefit"("tenantId", "official");

-- CreateIndex
CREATE INDEX "PayBenefit_tenantId_idx" ON "public"."PayBenefit"("tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "PayBenefitRule_benefitId_startsIn_key" ON "public"."PayBenefitRule"("benefitId", "startsIn");

-- CreateIndex
CREATE UNIQUE INDEX "PayAmount_tenantId_memberId_from_to_what_key" ON "public"."PayAmount"("tenantId", "memberId", "from", "to", "what");

-- AddForeignKey
ALTER TABLE "public"."PayBenefit" ADD CONSTRAINT "PayBenefit_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "public"."Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."PayBenefitRule" ADD CONSTRAINT "PayBenefitRule_benefitId_fkey" FOREIGN KEY ("benefitId") REFERENCES "public"."PayBenefit"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."PayBenefitPerson" ADD CONSTRAINT "PayBenefitPerson_benefitId_fkey" FOREIGN KEY ("benefitId") REFERENCES "public"."PayBenefit"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."PayAmount" ADD CONSTRAINT "PayAmount_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "public"."Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."PayPeriodChoice" ADD CONSTRAINT "PayPeriodChoice_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "public"."Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

