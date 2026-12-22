-- Breaks for people who work at the place: activities in a list of their own, paid or not, with a usual length.
ALTER TABLE "Activity" ADD COLUMN "forStaff" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "paid" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN "minMinutes" INTEGER,
ADD COLUMN "maxMinutes" INTEGER;
