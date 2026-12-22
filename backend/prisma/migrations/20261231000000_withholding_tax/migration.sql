-- Withholding tax in Staff pay. Off everywhere until a place switches it on; nothing that exists changes.
-- CreateEnum
CREATE TYPE "PayAdditionTax" AS ENUM ('REGULAR', 'EXTRA', 'BENEFIT', 'FREE');

-- AlterTable
ALTER TABLE "PaySettings" ADD COLUMN     "withholdingTax" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "PayBenefit" ADD COLUMN     "tax" "PayAdditionTax";

-- CreateTable
CREATE TABLE "PayTaxWage" (
    "tenantId" TEXT NOT NULL,
    "memberId" TEXT NOT NULL,
    "startsOn" TEXT NOT NULL,
    "minimumWage" BOOLEAN NOT NULL,
    "typedById" TEXT NOT NULL,
    "typedByName" TEXT NOT NULL,
    "typedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PayTaxWage_pkey" PRIMARY KEY ("tenantId","memberId","startsOn")
);

-- CreateTable
CREATE TABLE "PayTaxYear" (
    "tenantId" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "memberId" TEXT NOT NULL,
    "earlierEmployer" BOOLEAN,
    "otherTaxable" INTEGER,
    "otherWithheld" INTEGER,
    "otherBenefits" INTEGER,
    "otherMonths" INTEGER,
    "beforeDay" TEXT,
    "beforeTaxable" INTEGER,
    "beforeWithheld" INTEGER,
    "beforeBenefits" INTEGER,
    "typedById" TEXT NOT NULL,
    "typedByName" TEXT NOT NULL,
    "typedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PayTaxYear_pkey" PRIMARY KEY ("tenantId","year","memberId")
);

-- CreateTable
CREATE TABLE "PayPayday" (
    "tenantId" TEXT NOT NULL,
    "from" TEXT NOT NULL,
    "to" TEXT NOT NULL,
    "paidOn" TEXT NOT NULL,

    CONSTRAINT "PayPayday_pkey" PRIMARY KEY ("tenantId","from","to")
);

-- AddForeignKey
ALTER TABLE "PayTaxWage" ADD CONSTRAINT "PayTaxWage_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayTaxYear" ADD CONSTRAINT "PayTaxYear_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayPayday" ADD CONSTRAINT "PayPayday_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

