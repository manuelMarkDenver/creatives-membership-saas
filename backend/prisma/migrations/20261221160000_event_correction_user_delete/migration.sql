-- Deleting a user must keep working: corrections about a person go with that person (like their
-- other per-person rows), and a correction keeps its history with "who" cleared if the editor is deleted.

-- DropForeignKey
ALTER TABLE "public"."EventCorrection" DROP CONSTRAINT "EventCorrection_memberId_fkey";
ALTER TABLE "public"."EventCorrection" DROP CONSTRAINT "EventCorrection_createdById_fkey";

-- AlterTable
ALTER TABLE "public"."EventCorrection" ALTER COLUMN "createdById" DROP NOT NULL;

-- AddForeignKey
ALTER TABLE "public"."EventCorrection" ADD CONSTRAINT "EventCorrection_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "public"."User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "public"."EventCorrection" ADD CONSTRAINT "EventCorrection_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "public"."User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
