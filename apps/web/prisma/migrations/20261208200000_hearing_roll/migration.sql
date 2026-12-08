-- Phase 3, lot 4هـ: «تعيين الجلسة» and «جدول الجلسة» (art. 90; plan of lot 4, decisions 3 and 4; IR-46, IR-51).
--   1. HearingListing: who listed the file and when; a move keeps the listing, its outcome MOVED, when it
--      happened and the hearing the file went to. One open listing per file, and per file and hearing: the
--      unique index on (hearingId, caseFileId) becomes partial, so that a file moved back to a hearing it
--      left is listed there again while the listing of the move stays. A listing is never deleted (the
--      runtime role is refused DELETE, src/cli/db-roles.ts).
--   2. HearingRoll: a version of the roll of a hearing, the ordered list of its files and its sha256,
--      written once, never changed nor deleted (src/cli/db-roles.ts).
--
-- Expands only: new nullable columns, a new table, and a unique index made partial. The running version
-- writes no listing (none exists before this lot) and reads none of the new columns.

ALTER TABLE "HearingListing"
  ADD COLUMN "listedAt" TIMESTAMPTZ(3),
  ADD COLUMN "listedByUserId" UUID,
  ADD COLUMN "outcomeAt" TIMESTAMPTZ(3),
  ADD COLUMN "movedToHearingId" UUID;

ALTER TABLE "HearingListing" ADD CONSTRAINT "HearingListing_listedByUserId_fkey" FOREIGN KEY ("listedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "HearingListing" ADD CONSTRAINT "HearingListing_movedToHearingId_fkey" FOREIGN KEY ("movedToHearingId") REFERENCES "Hearing"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A move names the hearing the file went to and when; only a move does.
ALTER TABLE "HearingListing" ADD CONSTRAINT "HearingListing_moved_check"
  CHECK (
    ("outcome" IS DISTINCT FROM 'MOVED' AND "movedToHearingId" IS NULL)
    OR ("outcome" = 'MOVED' AND "movedToHearingId" IS NOT NULL AND "outcomeAt" IS NOT NULL AND "movedToHearingId" <> "hearingId")
  );

DROP INDEX "HearingListing_hearingId_caseFileId_key";
CREATE UNIQUE INDEX "HearingListing_open_per_hearing_key" ON "HearingListing"("hearingId", "caseFileId") WHERE "outcome" IS NULL;
CREATE UNIQUE INDEX "HearingListing_open_per_case_key" ON "HearingListing"("caseFileId") WHERE "outcome" IS NULL;
CREATE INDEX "HearingListing_hearingId_idx" ON "HearingListing"("hearingId");
CREATE INDEX "HearingListing_caseFileId_idx" ON "HearingListing"("caseFileId");

-- CreateTable
CREATE TABLE "HearingRoll" (
    "id" UUID NOT NULL,
    "hearingId" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "caseFileIds" UUID[] NOT NULL,
    "sha256" CHAR(64) NOT NULL,
    "recordedAt" TIMESTAMPTZ(3) NOT NULL,
    "causeCaseFileId" UUID NOT NULL,

    CONSTRAINT "HearingRoll_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "HearingRoll_version_check" CHECK ("version" > 0),
    CONSTRAINT "HearingRoll_sha256_check" CHECK ("sha256" ~ '^[0-9a-f]{64}$')
);

CREATE UNIQUE INDEX "HearingRoll_hearingId_version_key" ON "HearingRoll"("hearingId", "version");

ALTER TABLE "HearingRoll" ADD CONSTRAINT "HearingRoll_hearingId_fkey" FOREIGN KEY ("hearingId") REFERENCES "Hearing"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "HearingRoll" ADD CONSTRAINT "HearingRoll_causeCaseFileId_fkey" FOREIGN KEY ("causeCaseFileId") REFERENCES "CaseFile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
