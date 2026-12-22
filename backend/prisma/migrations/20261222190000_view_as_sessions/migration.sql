-- A super admin looking at a place as its owner. Additive only: one new table, nothing existing changes.

-- CreateEnum
CREATE TYPE "public"."ViewAsMode" AS ENUM ('VIEW_ONLY', 'FULL');

-- CreateTable
CREATE TABLE "public"."ViewAsSession" (
    "id" TEXT NOT NULL,
    "adminUserId" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "mode" "public"."ViewAsMode" NOT NULL DEFAULT 'VIEW_ONLY',
    "reason" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "endedAt" TIMESTAMP(3),

    CONSTRAINT "ViewAsSession_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ViewAsSession_adminUserId_endedAt_idx" ON "public"."ViewAsSession"("adminUserId", "endedAt");

-- CreateIndex
CREATE INDEX "ViewAsSession_tenantId_startedAt_idx" ON "public"."ViewAsSession"("tenantId", "startedAt");

-- AddForeignKey
ALTER TABLE "public"."ViewAsSession" ADD CONSTRAINT "ViewAsSession_adminUserId_fkey" FOREIGN KEY ("adminUserId") REFERENCES "public"."User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."ViewAsSession" ADD CONSTRAINT "ViewAsSession_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "public"."Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
