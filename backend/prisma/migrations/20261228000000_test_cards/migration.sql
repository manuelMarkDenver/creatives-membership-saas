CREATE TABLE "TestCard" (
    "tenantId" TEXT NOT NULL,
    "uid" TEXT NOT NULL,
    "type" "CardType" NOT NULL DEFAULT 'MONTHLY',
    "memberId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "TestCard_pkey" PRIMARY KEY ("tenantId", "uid")
);
CREATE INDEX "TestCard_memberId_idx" ON "TestCard"("memberId");
ALTER TABLE "TestCard" ADD CONSTRAINT "TestCard_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "TestCard" ADD CONSTRAINT "TestCard_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
