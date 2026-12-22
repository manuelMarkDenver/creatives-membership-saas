-- Photos and avatars on the tap screen. Additive.
ALTER TABLE "Tenant" ADD COLUMN "tabletPhotosEnabled" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "GymMemberProfile" ADD COLUMN "avatar" TEXT;
ALTER TABLE "GymMemberProfile" ADD COLUMN "photoVersion" TEXT;

-- People who have a photo already. updatedAt moves too, so tablets get them on their next sync.
UPDATE "GymMemberProfile" p SET "photoVersion" = '1', "updatedAt" = CURRENT_TIMESTAMP
FROM "User" u WHERE u."id" = p."userId" AND u."photoUrl" IS NOT NULL;
