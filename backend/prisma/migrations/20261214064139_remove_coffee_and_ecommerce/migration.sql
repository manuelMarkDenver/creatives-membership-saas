-- AlterEnum
BEGIN;
CREATE TYPE "public"."BusinessCategory_new" AS ENUM ('GYM', 'OTHER');
ALTER TABLE "public"."Tenant" ALTER COLUMN "category" TYPE "public"."BusinessCategory_new" USING ("category"::text::"public"."BusinessCategory_new");
ALTER TYPE "public"."BusinessCategory" RENAME TO "BusinessCategory_old";
ALTER TYPE "public"."BusinessCategory_new" RENAME TO "BusinessCategory";
DROP TYPE "public"."BusinessCategory_old";
COMMIT;

-- DropForeignKey
ALTER TABLE "public"."CoffeeCustomerProfile" DROP CONSTRAINT "CoffeeCustomerProfile_tenantId_fkey";

-- DropForeignKey
ALTER TABLE "public"."CoffeeCustomerProfile" DROP CONSTRAINT "CoffeeCustomerProfile_userId_fkey";

-- DropTable
DROP TABLE "public"."CoffeeCustomerProfile";

-- DropEnum
DROP TYPE "public"."CoffeeRole";

-- DropEnum
DROP TYPE "public"."EcommerceRole";

