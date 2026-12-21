-- What a place pays Tap1k: one billing record per tenant, plus its invoices. Additive only: the old
-- Plan / Subscription / Payment and BusinessUnit / SaasSubscription / SaasTenantPlan tables stay.

-- CreateEnum
CREATE TYPE "public"."TenantBillingCycle" AS ENUM ('MONTHLY', 'YEARLY');

-- CreateEnum
CREATE TYPE "public"."TenantInvoiceType" AS ENUM ('ADD_BLOCKS', 'RENEWAL');

-- CreateEnum
CREATE TYPE "public"."TenantInvoiceStatus" AS ENUM ('PENDING', 'PAID', 'CANCELLED');

-- CreateTable
CREATE TABLE "public"."TenantBilling" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "priceGroup" TEXT NOT NULL,
    "priceGroupOverride" BOOLEAN NOT NULL DEFAULT false,
    "complimentary" BOOLEAN NOT NULL DEFAULT false,
    "cycle" "public"."TenantBillingCycle" NOT NULL DEFAULT 'MONTHLY',
    "blocks" INTEGER NOT NULL DEFAULT 1,
    "carryBlocks" INTEGER,
    "nextBlocks" INTEGER,
    "blockSize" INTEGER NOT NULL,
    "firstBlockPrice" INTEGER NOT NULL,
    "extraBlockPrice" INTEGER NOT NULL,
    "extraBranchPrice" INTEGER NOT NULL,
    "yearlyMonths" INTEGER NOT NULL,
    "periodStart" DATE NOT NULL,
    "periodEnd" DATE NOT NULL,
    "anchorDay" INTEGER NOT NULL,
    "trialEndsOn" DATE,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TenantBilling_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."TenantInvoice" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "billingId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "type" "public"."TenantInvoiceType" NOT NULL,
    "status" "public"."TenantInvoiceStatus" NOT NULL DEFAULT 'PENDING',
    "amount" INTEGER NOT NULL,
    "cycle" "public"."TenantBillingCycle" NOT NULL,
    "previousBlocks" INTEGER NOT NULL,
    "blocks" INTEGER NOT NULL,
    "branches" INTEGER NOT NULL,
    "periodStart" DATE NOT NULL,
    "periodEnd" DATE NOT NULL,
    "daysLeft" INTEGER,
    "daysInPeriod" INTEGER,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "paidAt" TIMESTAMP(3),
    "paymentMethod" TEXT,
    "paymentRef" TEXT,
    "paidById" TEXT,
    "cancelledAt" TIMESTAMP(3),
    "cancelledById" TEXT,

    CONSTRAINT "TenantInvoice_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "TenantBilling_tenantId_key" ON "public"."TenantBilling"("tenantId");

-- CreateIndex
CREATE INDEX "TenantBilling_periodEnd_idx" ON "public"."TenantBilling"("periodEnd");

-- CreateIndex
CREATE INDEX "TenantInvoice_status_idx" ON "public"."TenantInvoice"("status");

-- CreateIndex
CREATE UNIQUE INDEX "TenantInvoice_tenantId_number_key" ON "public"."TenantInvoice"("tenantId", "number");

-- AddForeignKey
ALTER TABLE "public"."TenantBilling" ADD CONSTRAINT "TenantBilling_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "public"."Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."TenantInvoice" ADD CONSTRAINT "TenantInvoice_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "public"."Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."TenantInvoice" ADD CONSTRAINT "TenantInvoice_billingId_fkey" FOREIGN KEY ("billingId") REFERENCES "public"."TenantBilling"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Every existing place gets a record that can't lock anyone out: free of charge (complimentary, so no
-- limit), with enough blocks for its people today (homes have one block). A super admin turns billing
-- on per place. Groups, prices and the count are the same as price-groups.ts and billable-people.ts.
WITH place AS (
  SELECT
    t."id",
    t."trialDurationDays",
    CASE
      WHEN t."placeType" = 'home' THEN 'home'
      WHEN t."placeType" IN ('office', 'staff-shifts', 'construction', 'farm', 'dorm', 'subdivision', 'school', 'community-center', 'church') THEN 'tens'
      ELSE 'bands'
    END AS "priceGroup",
    COALESCE(t."featureOverrides" ->> 'expiry', 'true') = 'false' AS "neverExpires",
    (now() AT TIME ZONE 'Asia/Manila')::date AS "today"
  FROM "public"."Tenant" t
),
counted AS (
  SELECT
    p.*,
    (
      SELECT COUNT(*)
      FROM "public"."User" u
      JOIN "public"."GymMemberProfile" m ON m."userId" = u."id"
      WHERE m."tenantId" = p."id"
        AND u."role" = 'CLIENT'
        AND u."deletedAt" IS NULL
        AND m."deletedAt" IS NULL
        AND m."status" <> 'SUSPENDED'
        AND CASE
          WHEN p."priceGroup" <> 'bands' OR p."neverExpires" THEN
            m."status" NOT IN ('CANCELLED', 'INACTIVE')
            OR EXISTS (SELECT 1 FROM "public"."Card" c WHERE c."memberId" = u."id" AND c."active")
          ELSE EXISTS (
            SELECT 1 FROM "public"."GymMemberSubscription" s
            WHERE s."memberId" = u."id"
              AND s."tenantId" = p."id"
              AND s."status" = 'ACTIVE'
              AND s."startDate" <= (now() AT TIME ZONE 'UTC')::date
              AND s."endDate" > (now() AT TIME ZONE 'UTC')::date
          )
        END
    ) AS "people"
  FROM place p
)
INSERT INTO "public"."TenantBilling" (
  "id", "tenantId", "priceGroup", "complimentary", "blocks",
  "blockSize", "firstBlockPrice", "extraBlockPrice", "extraBranchPrice", "yearlyMonths",
  "periodStart", "periodEnd", "anchorDay", "trialEndsOn", "updatedAt"
)
SELECT
  gen_random_uuid()::text,
  c."id",
  c."priceGroup",
  true,
  CASE c."priceGroup"
    WHEN 'home' THEN 1
    WHEN 'tens' THEN GREATEST(1, CEIL(c."people" / 10.0))::int
    ELSE GREATEST(1, CEIL(c."people" / 100.0))::int
  END,
  CASE c."priceGroup" WHEN 'bands' THEN 100 ELSE 10 END,
  CASE c."priceGroup" WHEN 'home' THEN 149 WHEN 'tens' THEN 499 ELSE 999 END,
  CASE c."priceGroup" WHEN 'home' THEN 0 WHEN 'tens' THEN 499 ELSE 500 END,
  CASE c."priceGroup" WHEN 'home' THEN 0 ELSE 299 END,
  10,
  c."today",
  c."today" + c."trialDurationDays",
  EXTRACT(DAY FROM c."today" + c."trialDurationDays")::int,
  c."today" + c."trialDurationDays",
  CURRENT_TIMESTAMP
FROM counted c;
