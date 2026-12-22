-- People who work at the place: they tap in and out for their hours and never need a pass.
ALTER TABLE "GymMemberProfile" ADD COLUMN "isStaff" BOOLEAN NOT NULL DEFAULT false;
