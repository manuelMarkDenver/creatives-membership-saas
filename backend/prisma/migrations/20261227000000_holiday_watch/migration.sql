-- The weekly look at the public list of proclamations. It only tells a person what is new.
-- CreateTable
CREATE TABLE "HolidayWatch" (
    "id" TEXT NOT NULL,
    "triedAt" TIMESTAMP(3),
    "readAt" TIMESTAMP(3),
    "problem" "RatePageProblem",
    "problemText" TEXT,
    "newestOn" TEXT,
    "localCount" INTEGER NOT NULL DEFAULT 0,
    "lookedAt" TIMESTAMP(3),
    "lookedByName" TEXT,

    CONSTRAINT "HolidayWatch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HolidayProclamation" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "signedOn" TEXT NOT NULL,
    "link" TEXT NOT NULL,
    "foundAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lookedAt" TIMESTAMP(3),
    "lookedByName" TEXT,

    CONSTRAINT "HolidayProclamation_pkey" PRIMARY KEY ("id")
);
