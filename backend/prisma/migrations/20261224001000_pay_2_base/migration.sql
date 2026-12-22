-- A login the owner lets into Staff pay.
ALTER TABLE "User" ADD COLUMN "canManagePay" BOOLEAN NOT NULL DEFAULT false;
-- No fixed hours (a general manager, a chairman); and the last day someone worked here.
ALTER TABLE "GymMemberProfile" ADD COLUMN "flexibleHours" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "GymMemberProfile" ADD COLUMN "endedOn" TEXT;
