-- CreateTable
CREATE TABLE "public"."TerminalPairingCode" (
    "id" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "terminalId" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TerminalPairingCode_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "TerminalPairingCode_codeHash_key" ON "public"."TerminalPairingCode"("codeHash");

-- CreateIndex
CREATE INDEX "TerminalPairingCode_terminalId_idx" ON "public"."TerminalPairingCode"("terminalId");
