-- CreateEnum
CREATE TYPE "HolidayKind" AS ENUM ('REGULAR', 'SPECIAL', 'SPECIAL_WORKING');

-- CreateEnum
CREATE TYPE "HolidayListStatus" AS ENUM ('DRAFT', 'CONFIRMED');

-- CreateTable
CREATE TABLE "HolidayList" (
    "id" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "status" "HolidayListStatus" NOT NULL DEFAULT 'DRAFT',
    "days" JSONB NOT NULL,
    "issuance" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "confirmedById" TEXT,
    "confirmedByName" TEXT,
    "confirmedAt" TIMESTAMP(3),

    CONSTRAINT "HolidayList_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PlaceHoliday" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" "HolidayKind",
    "createdById" TEXT,
    "createdByName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "removedAt" TIMESTAMP(3),
    "removedByName" TEXT,

    CONSTRAINT "PlaceHoliday_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "HolidayList_year_status_idx" ON "HolidayList"("year", "status");

-- CreateIndex
CREATE INDEX "PlaceHoliday_tenantId_date_idx" ON "PlaceHoliday"("tenantId", "date");

-- AddForeignKey
ALTER TABLE "PlaceHoliday" ADD CONSTRAINT "PlaceHoliday_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Pay was worked out with a confirmed list, so nobody changes or deletes one, whatever the code does.
CREATE FUNCTION "keep_confirmed_holiday_list"() RETURNS trigger AS $$
BEGIN
  IF OLD."status" = 'CONFIRMED' THEN
    RAISE EXCEPTION 'A confirmed list of holidays is never changed or deleted';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "HolidayList_keep_confirmed" BEFORE UPDATE OR DELETE ON "HolidayList"
  FOR EACH ROW EXECUTE FUNCTION "keep_confirmed_holiday_list"();
