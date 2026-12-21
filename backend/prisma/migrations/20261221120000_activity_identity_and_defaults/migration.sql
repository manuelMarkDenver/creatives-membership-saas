-- Activities v2: stable code, DEFAULT (IN/OUT) vs CUSTOM, who created it. Rows are never deleted:
-- a removed custom activity is archivedAt (restorable), so codes stay unique over all rows.

-- CreateEnum
CREATE TYPE "public"."ActivityKind" AS ENUM ('DEFAULT', 'CUSTOM');

-- AlterTable (code is filled below, then made NOT NULL)
ALTER TABLE "public"."Activity" ADD COLUMN     "code" TEXT,
ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "defaultName" TEXT,
ADD COLUMN     "kind" "public"."ActivityKind" NOT NULL DEFAULT 'CUSTOM';

-- Backfill codes for activities made before this migration: a slug of the name ("Coffee break" ->
-- "coffee-break"); -2, -3 ... for repeats within a tenant. "in" and "out" belong to the defaults, so a
-- custom one with that slug starts at -2. (v1 was never deployed, so there are few or no rows here.)
WITH slugged AS (
  SELECT "id", "tenantId", "createdAt",
         COALESCE(NULLIF(TRIM(BOTH '-' FROM REGEXP_REPLACE(LOWER(TRIM("name")), '[^a-z0-9]+', '-', 'g')), ''), 'activity') AS base
  FROM "public"."Activity"
), numbered AS (
  SELECT "id", base,
         ROW_NUMBER() OVER (PARTITION BY "tenantId", base ORDER BY "createdAt", "id")
           + CASE WHEN base IN ('in', 'out') THEN 1 ELSE 0 END AS n
  FROM slugged
)
UPDATE "public"."Activity" a
SET "code" = CASE WHEN numbered.n = 1 THEN numbered.base ELSE numbered.base || '-' || numbered.n END
FROM numbered
WHERE a."id" = numbered."id";

ALTER TABLE "public"."Activity" ALTER COLUMN "code" SET NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX "Activity_tenantId_code_key" ON "public"."Activity"("tenantId", "code");

-- AddForeignKey
ALTER TABLE "public"."Activity" ADD CONSTRAINT "Activity_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "public"."User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- The two defaults for every existing tenant. Tenants made later get them from the app the first time
-- their activities are read (settings, tablet sync, hours), via the same unique (tenantId, code).
INSERT INTO "public"."Activity" ("id", "tenantId", "code", "kind", "name", "defaultName", "sortOrder", "createdAt", "updatedAt")
SELECT gen_random_uuid()::text, t."id", d.code, 'DEFAULT', d.name, d.name, d.sort, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "public"."Tenant" t
CROSS JOIN (VALUES ('in', 'IN', 0), ('out', 'OUT', 1)) AS d(code, name, sort)
ON CONFLICT ("tenantId", "code") DO NOTHING;
