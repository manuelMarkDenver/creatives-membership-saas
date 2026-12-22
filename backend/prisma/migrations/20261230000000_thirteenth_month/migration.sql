-- 13th month in Staff pay. Off everywhere until a place switches it on; nothing that exists changes.
-- AlterTable
ALTER TABLE "PaySettings" ADD COLUMN     "thirteenthMonth" BOOLEAN NOT NULL DEFAULT false;

-- An addition this place counts as basic pay. The law leaves additions out.
ALTER TABLE "PayBenefit" ADD COLUMN     "partOfBasic" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "PayThirteenthEarlier" (
    "tenantId" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "memberId" TEXT NOT NULL,
    "centavos" INTEGER NOT NULL,
    "before" TEXT NOT NULL,
    "typedById" TEXT NOT NULL,
    "typedByName" TEXT NOT NULL,
    "typedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PayThirteenthEarlier_pkey" PRIMARY KEY ("tenantId","year","memberId")
);

-- CreateTable
CREATE TABLE "PayThirteenthAmount" (
    "tenantId" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "memberId" TEXT NOT NULL,
    "centavos" INTEGER NOT NULL,
    "typedById" TEXT NOT NULL,
    "typedByName" TEXT NOT NULL,
    "typedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PayThirteenthAmount_pkey" PRIMARY KEY ("tenantId","year","memberId")
);

-- CreateTable
CREATE TABLE "PayThirteenthPayment" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "number" INTEGER NOT NULL,
    "paidOn" TEXT NOT NULL,
    "status" "PayRecordStatus" NOT NULL DEFAULT 'APPROVED',
    "lockedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lockedById" TEXT NOT NULL,
    "lockedByName" TEXT NOT NULL,
    "reopenedAt" TIMESTAMP(3),
    "reopenedById" TEXT,
    "reopenedByName" TEXT,
    "reopenReason" TEXT,
    "detail" JSONB NOT NULL,

    CONSTRAINT "PayThirteenthPayment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PayThirteenthLine" (
    "id" TEXT NOT NULL,
    "paymentId" TEXT NOT NULL,
    "memberId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "employeeCode" TEXT,
    "centavos" INTEGER NOT NULL,
    "detail" JSONB NOT NULL,

    CONSTRAINT "PayThirteenthLine_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PayThirteenthPayment_tenantId_year_number_key" ON "PayThirteenthPayment"("tenantId", "year", "number");

-- CreateIndex
CREATE INDEX "PayThirteenthLine_memberId_idx" ON "PayThirteenthLine"("memberId");

-- CreateIndex
CREATE UNIQUE INDEX "PayThirteenthLine_paymentId_memberId_key" ON "PayThirteenthLine"("paymentId", "memberId");

-- AddForeignKey
ALTER TABLE "PayThirteenthEarlier" ADD CONSTRAINT "PayThirteenthEarlier_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayThirteenthAmount" ADD CONSTRAINT "PayThirteenthAmount_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayThirteenthPayment" ADD CONSTRAINT "PayThirteenthPayment_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayThirteenthLine" ADD CONSTRAINT "PayThirteenthLine_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "PayThirteenthPayment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

