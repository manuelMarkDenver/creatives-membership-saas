-- CreateEnum
CREATE TYPE "LeaveRequestStatus" AS ENUM ('WAITING', 'APPROVED', 'DECLINED', 'CANCELLED');

-- AlterTable
ALTER TABLE "LeaveKind" ADD COLUMN     "askAfterwards" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "LeavePage" (
    "tenantId" TEXT NOT NULL,
    "isOn" BOOLEAN NOT NULL DEFAULT false,
    "token" TEXT NOT NULL,
    "round" INTEGER NOT NULL DEFAULT 0,
    "sendEmail" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LeavePage_pkey" PRIMARY KEY ("tenantId")
);

-- CreateTable
CREATE TABLE "LeaveAccess" (
    "id" TEXT NOT NULL,
    "memberId" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "pinHash" TEXT,
    "codeHash" TEXT,
    "codeExpiresAt" TIMESTAMP(3),
    "session" TEXT NOT NULL,
    "givenById" TEXT,
    "givenByName" TEXT,
    "givenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LeaveAccess_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LeaveSignInTry" (
    "tenantId" TEXT NOT NULL,
    "codeKey" TEXT NOT NULL,
    "tries" INTEGER NOT NULL,
    "blockedUntil" TIMESTAMP(3),
    "lastTryAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LeaveSignInTry_pkey" PRIMARY KEY ("tenantId","codeKey")
);

-- CreateTable
CREATE TABLE "LeaveRequest" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "memberId" TEXT NOT NULL,
    "kindId" TEXT NOT NULL,
    "from" TEXT NOT NULL,
    "to" TEXT NOT NULL,
    "half" BOOLEAN NOT NULL DEFAULT false,
    "dayCount" DOUBLE PRECISION NOT NULL,
    "note" TEXT,
    "status" "LeaveRequestStatus" NOT NULL DEFAULT 'WAITING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedAt" TIMESTAMP(3),
    "decidedById" TEXT,
    "decidedByName" TEXT,
    "declineReason" TEXT,
    "leaveId" TEXT,

    CONSTRAINT "LeaveRequest_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "LeavePage_token_key" ON "LeavePage"("token");

-- CreateIndex
CREATE UNIQUE INDEX "LeaveAccess_memberId_key" ON "LeaveAccess"("memberId");

-- CreateIndex
CREATE INDEX "LeaveAccess_tenantId_idx" ON "LeaveAccess"("tenantId");

-- CreateIndex
CREATE INDEX "LeaveSignInTry_lastTryAt_idx" ON "LeaveSignInTry"("lastTryAt");

-- CreateIndex
CREATE UNIQUE INDEX "LeaveRequest_leaveId_key" ON "LeaveRequest"("leaveId");

-- CreateIndex
CREATE INDEX "LeaveRequest_tenantId_status_createdAt_idx" ON "LeaveRequest"("tenantId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "LeaveRequest_memberId_createdAt_idx" ON "LeaveRequest"("memberId", "createdAt");

-- AddForeignKey
ALTER TABLE "LeavePage" ADD CONSTRAINT "LeavePage_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeaveAccess" ADD CONSTRAINT "LeaveAccess_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeaveAccess" ADD CONSTRAINT "LeaveAccess_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeaveRequest" ADD CONSTRAINT "LeaveRequest_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeaveRequest" ADD CONSTRAINT "LeaveRequest_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeaveRequest" ADD CONSTRAINT "LeaveRequest_kindId_fkey" FOREIGN KEY ("kindId") REFERENCES "LeaveKind"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeaveRequest" ADD CONSTRAINT "LeaveRequest_leaveId_fkey" FOREIGN KEY ("leaveId") REFERENCES "Leave"("id") ON DELETE SET NULL ON UPDATE CASCADE;

