-- Phase 4, lot 4ك (docs/phases/phase-4.md, «الشطر 4ك»; arts. 102, 105, 602 and 628; س67, س124, س127): the tools of the spaces.
--   - JudgeNote: what one judge writes for himself on a file, encrypted for that judge and that file; one row for each.
--   - WrittenOrder: an order in the rapporteur's own words for an office of the registry; what became of it is written once.
--   - BriefReceipt: the printed receipt of a brief, once for a brief.
--   - DeadlineReminder: a reminder of a limit sent to an account, once for each last day of the limit.
--
-- Expands only: new types, new tables.

-- CreateEnum
CREATE TYPE "WrittenOrderTemplate" AS ENUM ('BLANK', 'NOTIFY_PERSON', 'REGISTERED_MAIL', 'KEEP_BRIEF', 'CALL_FILE');

-- CreateEnum
CREATE TYPE "WrittenOrderOutcome" AS ENUM ('EXECUTED', 'IMPOSSIBLE');

-- CreateTable
CREATE TABLE "JudgeNote" (
    "id" UUID NOT NULL,
    "caseFileId" UUID NOT NULL,
    "judgeUserId" UUID NOT NULL,
    "ciphertext" BYTEA NOT NULL,
    "iv" BYTEA NOT NULL,
    "tag" BYTEA NOT NULL,
    "keyVersion" INTEGER NOT NULL,
    "revision" INTEGER NOT NULL,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "JudgeNote_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WrittenOrder" (
    "id" UUID NOT NULL,
    "caseFileId" UUID NOT NULL,
    "documentId" UUID NOT NULL,
    "template" "WrittenOrderTemplate" NOT NULL,
    "text" TEXT NOT NULL,
    "office" "RoleCode" NOT NULL,
    "partyId" UUID,
    "openToParties" BOOLEAN NOT NULL,
    "orderedByUserId" UUID NOT NULL,
    "orderedAt" TIMESTAMPTZ(3) NOT NULL,
    "executedAt" TIMESTAMPTZ(3),
    "executedByUserId" UUID,
    "executionOutcome" "WrittenOrderOutcome",
    "executedOn" DATE,
    "executionNote" TEXT,

    CONSTRAINT "WrittenOrder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BriefReceipt" (
    "briefId" UUID NOT NULL,
    "documentId" UUID NOT NULL,

    CONSTRAINT "BriefReceipt_pkey" PRIMARY KEY ("briefId")
);

-- CreateTable
CREATE TABLE "DeadlineReminder" (
    "id" UUID NOT NULL,
    "timeLimitId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "lastDay" TEXT NOT NULL,
    "sentAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "DeadlineReminder_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "JudgeNote_caseFileId_judgeUserId_key" ON "JudgeNote"("caseFileId", "judgeUserId");

-- CreateIndex
CREATE UNIQUE INDEX "WrittenOrder_documentId_key" ON "WrittenOrder"("documentId");

-- CreateIndex
CREATE INDEX "WrittenOrder_caseFileId_idx" ON "WrittenOrder"("caseFileId");

-- CreateIndex
CREATE UNIQUE INDEX "BriefReceipt_documentId_key" ON "BriefReceipt"("documentId");

-- CreateIndex
CREATE UNIQUE INDEX "DeadlineReminder_timeLimitId_userId_lastDay_key" ON "DeadlineReminder"("timeLimitId", "userId", "lastDay");

-- AddForeignKey
ALTER TABLE "JudgeNote" ADD CONSTRAINT "JudgeNote_caseFileId_fkey" FOREIGN KEY ("caseFileId") REFERENCES "CaseFile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WrittenOrder" ADD CONSTRAINT "WrittenOrder_caseFileId_fkey" FOREIGN KEY ("caseFileId") REFERENCES "CaseFile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WrittenOrder" ADD CONSTRAINT "WrittenOrder_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WrittenOrder" ADD CONSTRAINT "WrittenOrder_partyId_caseFileId_fkey" FOREIGN KEY ("partyId", "caseFileId") REFERENCES "CaseParty"("id", "caseFileId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BriefReceipt" ADD CONSTRAINT "BriefReceipt_briefId_fkey" FOREIGN KEY ("briefId") REFERENCES "Brief"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BriefReceipt" ADD CONSTRAINT "BriefReceipt_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeadlineReminder" ADD CONSTRAINT "DeadlineReminder_timeLimitId_fkey" FOREIGN KEY ("timeLimitId") REFERENCES "TimeLimit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


ALTER TABLE "JudgeNote" ADD CONSTRAINT "JudgeNote_sealed" CHECK (octet_length("iv") = 12 AND octet_length("tag") = 16 AND "keyVersion" >= 1 AND "revision" >= 1);
-- A row is of one judge and one file for good: only what he writes changes, each write after the last.
CREATE FUNCTION judge_note_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."id" IS DISTINCT FROM OLD."id" OR NEW."caseFileId" IS DISTINCT FROM OLD."caseFileId" OR NEW."judgeUserId" IS DISTINCT FROM OLD."judgeUserId"
     OR NEW."revision" IS DISTINCT FROM OLD."revision" + 1 THEN
    RAISE EXCEPTION 'JudgeNote_guard: a write follows the last one' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "JudgeNote_guard" BEFORE UPDATE ON "JudgeNote" FOR EACH ROW EXECUTE FUNCTION judge_note_guard();

ALTER TABLE "WrittenOrder"
  ADD CONSTRAINT "WrittenOrder_text" CHECK (length(btrim("text")) BETWEEN 1 AND 5000),
  ADD CONSTRAINT "WrittenOrder_office" CHECK ("office" IN ('CLERK_REGISTRATION', 'CLERK_NOTIFICATION', 'CLERK_HEARING')),
  ADD CONSTRAINT "WrittenOrder_execution" CHECK (
    ("executedAt" IS NULL) = ("executedByUserId" IS NULL)
    AND ("executedAt" IS NULL) = ("executionOutcome" IS NULL)
    AND ("executedAt" IS NULL) = ("executedOn" IS NULL)
    AND ("executedAt" IS NULL) = ("executionNote" IS NULL)
  );
-- What was ordered never changes, and what became of it is written once (expert_step_guard, lot 4و).
CREATE TRIGGER "WrittenOrder_guard" BEFORE UPDATE OR DELETE ON "WrittenOrder" FOR EACH ROW EXECUTE FUNCTION expert_step_guard('{executedAt,executedByUserId,executionOutcome,executedOn,executionNote}');
CREATE TRIGGER "BriefReceipt_guard" BEFORE UPDATE OR DELETE ON "BriefReceipt" FOR EACH ROW EXECUTE FUNCTION expert_step_guard('{}');

-- The signed record of an order, and the receipt of a brief, are of the very file.
CREATE FUNCTION space_tools_file() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  file uuid;
BEGIN
  IF TG_TABLE_NAME = 'BriefReceipt' THEN
    SELECT b."caseFileId" INTO file FROM "Brief" b WHERE b."id" = NEW."briefId";
  ELSE
    file := (to_jsonb(NEW) ->> 'caseFileId')::uuid;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM "Document" d WHERE d."id" = NEW."documentId" AND d."caseFileId" = file) THEN
    RAISE EXCEPTION '%_file: the document is of another file', TG_TABLE_NAME USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "WrittenOrder_file" BEFORE INSERT ON "WrittenOrder" FOR EACH ROW EXECUTE FUNCTION space_tools_file();
CREATE TRIGGER "BriefReceipt_file" BEFORE INSERT ON "BriefReceipt" FOR EACH ROW EXECUTE FUNCTION space_tools_file();
