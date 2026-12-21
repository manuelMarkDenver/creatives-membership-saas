-- Place types: each place gets words, features and a dashboard from its type
-- (backend/src/modules/place-types/place-types.ts). The old category stays for now.
ALTER TABLE "public"."Tenant" ADD COLUMN "placeType" TEXT NOT NULL DEFAULT 'general';

-- Existing places: GYM -> gym, OTHER -> general.
UPDATE "public"."Tenant" SET "placeType" = 'gym' WHERE "category" = 'GYM';
