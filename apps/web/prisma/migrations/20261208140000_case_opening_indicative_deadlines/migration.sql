-- Phase 3, lot 4a:
--   1. The rule tables may hold the indicative deadlines (rules/indicative-deadlines.json,
--      decision 109), which have no legal effect.
--   2. CaseOpening: the rapporteur opened a file assigned to him, from «ملفات جديدة»
--      (the conception, line 345); written once per opening, never changed nor deleted
--      (the runtime role is refused UPDATE and DELETE, src/cli/db-roles.ts).
--
-- Expands only: a new table and a wider check. The running version reads neither.

ALTER TABLE "RuleSet"
  DROP CONSTRAINT "RuleSet_kind_check",
  ADD CONSTRAINT "RuleSet_kind_check"
    CHECK ("kind" IN ('TIME_LIMITS', 'FEES', 'HOLIDAYS', 'INTEREST', 'CASE_TYPES', 'DISTRICTS', 'REFERRALS', 'JURISDICTION', 'DISTRIBUTION', 'INDICATIVE_DEADLINES'));

-- CreateTable
CREATE TABLE "CaseOpening" (
    "id" UUID NOT NULL,
    "caseFileId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "openedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "CaseOpening_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CaseOpening_caseFileId_userId_idx" ON "CaseOpening"("caseFileId", "userId");

-- AddForeignKey
ALTER TABLE "CaseOpening" ADD CONSTRAINT "CaseOpening_caseFileId_fkey" FOREIGN KEY ("caseFileId") REFERENCES "CaseFile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CaseOpening" ADD CONSTRAINT "CaseOpening_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
