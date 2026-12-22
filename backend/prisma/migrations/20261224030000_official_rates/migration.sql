CREATE TYPE "OfficialBenefit" AS ENUM ('SSS', 'PHILHEALTH', 'PAGIBIG');
CREATE TYPE "OfficialRateStatus" AS ENUM ('DRAFT', 'CONFIRMED');
CREATE TYPE "RatePageProblem" AS ENUM ('REFUSED', 'FAILED');

CREATE TABLE "OfficialRate" (
    "id" TEXT NOT NULL,
    "benefit" "OfficialBenefit" NOT NULL,
    "status" "OfficialRateStatus" NOT NULL DEFAULT 'DRAFT',
    "fromMonth" TEXT NOT NULL,
    "throughMonth" TEXT NOT NULL,
    "numbers" JSONB NOT NULL,
    "rule" JSONB NOT NULL,
    "issuance" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "note" TEXT,
    "checkedOn" TEXT,
    "checkedByName" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "confirmedById" TEXT,
    "confirmedByName" TEXT,
    "confirmedAt" TIMESTAMP(3),
    CONSTRAINT "OfficialRate_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "OfficialRate_benefit_status_fromMonth_idx" ON "OfficialRate"("benefit", "status", "fromMonth");

CREATE TABLE "OfficialRatePage" (
    "benefit" "OfficialBenefit" NOT NULL,
    "url" TEXT NOT NULL,
    "triedAt" TIMESTAMP(3),
    "readAt" TIMESTAMP(3),
    "problem" "RatePageProblem",
    "problemText" TEXT,
    "seenLines" JSONB,
    "lastLines" JSONB,
    "changedAt" TIMESTAMP(3),
    "lookedAt" TIMESTAMP(3),
    "lookedByName" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "OfficialRatePage_pkey" PRIMARY KEY ("benefit")
);

-- Pay was worked out with a confirmed rate, so nobody changes or deletes one, whatever the code does.
-- How long it was checked for can only move forward.
CREATE FUNCTION "keep_confirmed_official_rate"() RETURNS trigger AS $$
BEGIN
  IF OLD."status" = 'CONFIRMED' THEN
    IF TG_OP = 'DELETE' THEN
      RAISE EXCEPTION 'A confirmed official rate is never deleted';
    END IF;
    IF NEW."status" <> OLD."status" OR NEW."benefit" <> OLD."benefit" OR NEW."fromMonth" <> OLD."fromMonth"
       OR NEW."rule" <> OLD."rule" OR NEW."numbers" <> OLD."numbers" OR NEW."throughMonth" < OLD."throughMonth" THEN
      RAISE EXCEPTION 'A confirmed official rate is never changed';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "OfficialRate_keep_confirmed" BEFORE UPDATE OR DELETE ON "OfficialRate"
  FOR EACH ROW EXECUTE FUNCTION "keep_confirmed_official_rate"();
