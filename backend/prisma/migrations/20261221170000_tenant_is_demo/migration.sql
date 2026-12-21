-- Demo / sample places (seeded). Only these can have their history reset from the web (super admin).
ALTER TABLE "public"."Tenant" ADD COLUMN "isDemo" BOOLEAN NOT NULL DEFAULT false;

-- The demo gym made by prisma/seed-demo.js.
UPDATE "public"."Tenant" SET "isDemo" = true WHERE "slug" = 'gymbosslab-demo';
