-- Overtime, night, rest day, holiday, leave, late and absent in Staff pay. No row = everything off.
CREATE TABLE "PayPremiumSettings" (
    "tenantId" TEXT NOT NULL,
    "overtime" BOOLEAN NOT NULL DEFAULT false,
    "night" BOOLEAN NOT NULL DEFAULT false,
    "restDay" BOOLEAN NOT NULL DEFAULT false,
    "specialDay" BOOLEAN NOT NULL DEFAULT false,
    "regularHoliday" BOOLEAN NOT NULL DEFAULT false,
    "holidayNotWorked" BOOLEAN NOT NULL DEFAULT false,
    "paidLeave" BOOLEAN NOT NULL DEFAULT false,
    "late" BOOLEAN NOT NULL DEFAULT false,
    "absent" BOOLEAN NOT NULL DEFAULT false,
    "overtimeByItself" BOOLEAN NOT NULL DEFAULT false,
    "needsDayBefore" BOOLEAN NOT NULL DEFAULT true,
    "percentages" JSONB NOT NULL DEFAULT '{}',
    "daysPerYear" DOUBLE PRECISION,
    "coversRestDays" BOOLEAN,
    "coversSpecialDays" BOOLEAN,
    "coversRegularHolidays" BOOLEAN,
    "updatedById" TEXT,
    "updatedByName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PayPremiumSettings_pkey" PRIMARY KEY ("tenantId")
);

CREATE TABLE "PayOvertimeTick" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "memberId" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "seconds" INTEGER NOT NULL,
    "tickedById" TEXT NOT NULL,
    "tickedByName" TEXT NOT NULL,
    "tickedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PayOvertimeTick_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PayOvertimeTick_tenantId_memberId_date_key" ON "PayOvertimeTick"("tenantId", "memberId", "date");

ALTER TABLE "PayPremiumSettings" ADD CONSTRAINT "PayPremiumSettings_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PayOvertimeTick" ADD CONSTRAINT "PayOvertimeTick_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
