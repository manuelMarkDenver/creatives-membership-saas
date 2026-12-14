-- AlterTable
ALTER TABLE "public"."User" ADD COLUMN     "kioskPinHash" TEXT;

-- CreateTable
CREATE TABLE "public"."MemberPayment" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "memberId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "terminalId" TEXT,
    "kind" TEXT NOT NULL,
    "durationDays" INTEGER NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "paidAt" TIMESTAMP(3) NOT NULL,
    "voidsPaymentId" TEXT,
    "createdByStaffId" TEXT,
    "subscriptionId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MemberPayment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."SyncEvent" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "terminalId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "code" TEXT,
    "message" TEXT,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SyncEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "MemberPayment_subscriptionId_key" ON "public"."MemberPayment"("subscriptionId");

-- CreateIndex
CREATE INDEX "MemberPayment_tenantId_createdAt_idx" ON "public"."MemberPayment"("tenantId", "createdAt");

-- CreateIndex
CREATE INDEX "MemberPayment_memberId_idx" ON "public"."MemberPayment"("memberId");

-- CreateIndex
CREATE INDEX "SyncEvent_tenantId_receivedAt_idx" ON "public"."SyncEvent"("tenantId", "receivedAt");
