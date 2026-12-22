-- Everyone who already works at a place gets an employee code: E-001, E-002... in the order they were added.
-- Who: staff, and everyone at time-clock places (worksShifts in src/modules/access/shift-days.ts), deleted
-- ones too, since their hours are kept. A code someone has already, such as one from an import, stays.
-- "updatedAt" is left alone, so tablets don't fetch everyone again.
WITH taken AS (
  SELECT "tenantId", MAX(SUBSTRING("externalMemberId" FROM 3)::int) AS top
  FROM "GymMemberProfile"
  WHERE "externalMemberId" ~ '^E-[0-9]{1,8}$'
  GROUP BY "tenantId"
), waiting AS (
  SELECT p."id",
         COALESCE(taken.top, 0) + ROW_NUMBER() OVER (PARTITION BY p."tenantId" ORDER BY p."createdAt", p."id") AS n
  FROM "GymMemberProfile" p
  JOIN "Tenant" t ON t."id" = p."tenantId"
  JOIN "User" u ON u."id" = p."userId"
  LEFT JOIN taken ON taken."tenantId" = p."tenantId"
  WHERE p."externalMemberId" IS NULL
    AND u."role" = 'CLIENT'
    AND (p."isStaff" OR t."placeType" IN ('office', 'staff-shifts', 'construction', 'farm'))
)
UPDATE "GymMemberProfile" p
SET "externalMemberId" = 'E-' || LPAD(waiting.n::text, GREATEST(3, LENGTH(waiting.n::text)), '0')
FROM waiting
WHERE p."id" = waiting."id";
