-- AlterTable
ALTER TABLE "public"."GymMemberProfile" ALTER COLUMN "accessLevel" SET DEFAULT 'SINGLE_BRANCH';

-- AlterTable
ALTER TABLE "public"."Tenant" ADD COLUMN     "crossBranchAccessEnabled" BOOLEAN NOT NULL DEFAULT false;

-- Members were created with ALL_BRANCHES by default, which nobody chose deliberately.
-- Cross-branch access is now opt-in (per member, and only when the gym has the add-on).
UPDATE "public"."GymMemberProfile" SET "accessLevel" = 'SINGLE_BRANCH' WHERE "accessLevel" <> 'SINGLE_BRANCH';
