-- Collecting payment for a place's invoices: the public pay page, provider checkouts, payments reported by
-- a provider, and the outbox of billing events. Additive only. Every existing invoice gets its own payToken
-- (the default is worked out per row), and the server that is still running keeps working: every new column
-- has a default or may be empty.

-- CreateEnum
CREATE TYPE "public"."TenantInvoiceCheckoutStatus" AS ENUM ('CREATING', 'OPEN', 'PAID', 'CLOSED');

-- CreateEnum
CREATE TYPE "public"."ProviderPaymentOutcome" AS ENUM ('RECEIVED', 'APPLIED', 'PROBLEM');

-- CreateEnum
CREATE TYPE "public"."BillingEventStatus" AS ENUM ('PENDING', 'SENT', 'SKIPPED', 'DEAD');

-- AlterTable
ALTER TABLE "public"."SystemSettings" ADD COLUMN     "billingHowToPay" TEXT;

-- AlterTable
ALTER TABLE "public"."Tenant" ADD COLUMN     "country" TEXT NOT NULL DEFAULT 'PH';

-- AlterTable
ALTER TABLE "public"."TenantInvoice" ADD COLUMN     "currency" TEXT NOT NULL DEFAULT 'PHP',
ADD COLUMN     "payToken" TEXT NOT NULL DEFAULT replace(((gen_random_uuid())::text || (gen_random_uuid())::text), '-'::text, ''::text),
ADD COLUMN     "paymentLink" TEXT;

-- CreateTable
CREATE TABLE "public"."TenantInvoiceCheckout" (
    "id" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "activeFor" TEXT,
    "status" "public"."TenantInvoiceCheckoutStatus" NOT NULL DEFAULT 'CREATING',
    "externalId" TEXT,
    "url" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TenantInvoiceCheckout_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."ProviderPayment" (
    "id" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "checkoutId" TEXT,
    "invoiceId" TEXT,
    "tenantId" TEXT,
    "amountMinor" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "method" TEXT,
    "outcome" "public"."ProviderPaymentOutcome" NOT NULL DEFAULT 'RECEIVED',
    "problem" TEXT,
    "resolvedAt" TIMESTAMP(3),
    "resolvedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProviderPayment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."BillingEvent" (
    "id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "dedupeKey" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "status" "public"."BillingEventStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sentAt" TIMESTAMP(3),

    CONSTRAINT "BillingEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "TenantInvoiceCheckout_activeFor_key" ON "public"."TenantInvoiceCheckout"("activeFor");

-- CreateIndex
CREATE INDEX "TenantInvoiceCheckout_invoiceId_idx" ON "public"."TenantInvoiceCheckout"("invoiceId");

-- CreateIndex
CREATE UNIQUE INDEX "TenantInvoiceCheckout_provider_externalId_key" ON "public"."TenantInvoiceCheckout"("provider", "externalId");

-- CreateIndex
CREATE INDEX "ProviderPayment_outcome_resolvedAt_idx" ON "public"."ProviderPayment"("outcome", "resolvedAt");

-- CreateIndex
CREATE UNIQUE INDEX "ProviderPayment_provider_externalId_key" ON "public"."ProviderPayment"("provider", "externalId");

-- CreateIndex
CREATE UNIQUE INDEX "BillingEvent_dedupeKey_key" ON "public"."BillingEvent"("dedupeKey");

-- CreateIndex
CREATE INDEX "BillingEvent_status_nextAttemptAt_idx" ON "public"."BillingEvent"("status", "nextAttemptAt");

-- CreateIndex
CREATE UNIQUE INDEX "TenantInvoice_payToken_key" ON "public"."TenantInvoice"("payToken");

-- AddForeignKey
ALTER TABLE "public"."TenantInvoiceCheckout" ADD CONSTRAINT "TenantInvoiceCheckout_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "public"."TenantInvoice"("id") ON DELETE CASCADE ON UPDATE CASCADE;

