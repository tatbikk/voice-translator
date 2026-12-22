-- Phase 4, lot 4ز (docs/phases/phase-4.md; arts. 18 to 21 and 27):
--   - ProsecutionPresentation: the file presented to the prosecution, her receipt, the time asked for and fixed, her
--     conclusions; one in force a file (index ProsecutionPresentation_current). What was presented never changes, and each
--     later step is written once (trigger ProsecutionPresentation_guard).
--   - IncompetencePlea: the plea that the court has no jurisdiction over the subject matter, one a file; its day, its brief
--     never change, and its judgment is written once (trigger IncompetencePlea_guard).
--
-- Expands only: new tables.

-- CreateEnum
CREATE TYPE "PleaMode" AS ENUM ('PLEA', 'EX_OFFICIO');

-- CreateTable
CREATE TABLE "ProsecutionPresentation" (
    "id" UUID NOT NULL,
    "caseFileId" UUID NOT NULL,
    "orderDocumentId" UUID NOT NULL,
    "presentedByUserId" UUID NOT NULL,
    "presentedAt" TIMESTAMPTZ(3) NOT NULL,
    "briefIds" UUID[],
    "documentIds" UUID[],
    "receivedAt" TIMESTAMPTZ(3),
    "receivedByUserId" UUID,
    "requestedAt" TIMESTAMPTZ(3),
    "requestedDays" INTEGER,
    "grantedAt" TIMESTAMPTZ(3),
    "grantedDays" INTEGER,
    "grantDocumentId" UUID,
    "concludedAt" TIMESTAMPTZ(3),
    "conclusionsDocumentId" UUID,
    "concludedLate" BOOLEAN,
    "supersededAt" TIMESTAMPTZ(3),

    CONSTRAINT "ProsecutionPresentation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "IncompetencePlea" (
    "id" UUID NOT NULL,
    "caseFileId" UUID NOT NULL,
    "mode" "PleaMode" NOT NULL,
    "briefId" UUID,
    "raisedOn" DATE NOT NULL,
    "confirmedByUserId" UUID NOT NULL,
    "confirmedAt" TIMESTAMPTZ(3) NOT NULL,
    "orderDocumentId" UUID NOT NULL,
    "judgedAt" TIMESTAMPTZ(3),
    "judgmentDate" DATE,
    "competent" BOOLEAN,
    "operative" TEXT,
    "judgmentDocumentId" UUID,

    CONSTRAINT "IncompetencePlea_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ProsecutionPresentation_orderDocumentId_key" ON "ProsecutionPresentation"("orderDocumentId");

-- CreateIndex
CREATE UNIQUE INDEX "ProsecutionPresentation_grantDocumentId_key" ON "ProsecutionPresentation"("grantDocumentId");

-- CreateIndex
CREATE UNIQUE INDEX "ProsecutionPresentation_conclusionsDocumentId_key" ON "ProsecutionPresentation"("conclusionsDocumentId");

-- CreateIndex
CREATE INDEX "ProsecutionPresentation_caseFileId_idx" ON "ProsecutionPresentation"("caseFileId");

-- CreateIndex
CREATE UNIQUE INDEX "IncompetencePlea_caseFileId_key" ON "IncompetencePlea"("caseFileId");

-- CreateIndex
CREATE UNIQUE INDEX "IncompetencePlea_orderDocumentId_key" ON "IncompetencePlea"("orderDocumentId");

-- CreateIndex
CREATE UNIQUE INDEX "IncompetencePlea_judgmentDocumentId_key" ON "IncompetencePlea"("judgmentDocumentId");

-- CreateIndex
CREATE INDEX "IncompetencePlea_briefId_idx" ON "IncompetencePlea"("briefId");

-- AddForeignKey
ALTER TABLE "ProsecutionPresentation" ADD CONSTRAINT "ProsecutionPresentation_caseFileId_fkey" FOREIGN KEY ("caseFileId") REFERENCES "CaseFile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProsecutionPresentation" ADD CONSTRAINT "ProsecutionPresentation_orderDocumentId_fkey" FOREIGN KEY ("orderDocumentId") REFERENCES "Document"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProsecutionPresentation" ADD CONSTRAINT "ProsecutionPresentation_grantDocumentId_fkey" FOREIGN KEY ("grantDocumentId") REFERENCES "Document"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProsecutionPresentation" ADD CONSTRAINT "ProsecutionPresentation_conclusionsDocumentId_fkey" FOREIGN KEY ("conclusionsDocumentId") REFERENCES "Document"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IncompetencePlea" ADD CONSTRAINT "IncompetencePlea_caseFileId_fkey" FOREIGN KEY ("caseFileId") REFERENCES "CaseFile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IncompetencePlea" ADD CONSTRAINT "IncompetencePlea_briefId_fkey" FOREIGN KEY ("briefId") REFERENCES "Brief"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IncompetencePlea" ADD CONSTRAINT "IncompetencePlea_orderDocumentId_fkey" FOREIGN KEY ("orderDocumentId") REFERENCES "Document"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IncompetencePlea" ADD CONSTRAINT "IncompetencePlea_judgmentDocumentId_fkey" FOREIGN KEY ("judgmentDocumentId") REFERENCES "Document"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- One presentation in force a file: another takes its place, never beside it.
CREATE UNIQUE INDEX "ProsecutionPresentation_current" ON "ProsecutionPresentation"("caseFileId") WHERE "supersededAt" IS NULL;

ALTER TABLE "ProsecutionPresentation"
  ADD CONSTRAINT "ProsecutionPresentation_steps_check" CHECK (
    ("receivedAt" IS NULL) = ("receivedByUserId" IS NULL)
    AND ("receivedAt" IS NULL OR "receivedAt" >= "presentedAt")
    AND ("requestedAt" IS NULL) = ("requestedDays" IS NULL)
    AND ("requestedAt" IS NULL OR "receivedAt" IS NOT NULL)
    AND ("grantedAt" IS NULL) = ("grantedDays" IS NULL)
    AND ("grantedAt" IS NULL) = ("grantDocumentId" IS NULL)
    AND ("grantedAt" IS NULL OR "requestedAt" IS NOT NULL)
    AND ("concludedAt" IS NULL) = ("conclusionsDocumentId" IS NULL)
    AND ("concludedAt" IS NULL) = ("concludedLate" IS NULL)
  ),
  ADD CONSTRAINT "ProsecutionPresentation_days_check" CHECK (
    ("requestedDays" IS NULL OR "requestedDays" BETWEEN 1 AND 90) AND ("grantedDays" IS NULL OR "grantedDays" BETWEEN 1 AND 90)
  );

ALTER TABLE "IncompetencePlea"
  ADD CONSTRAINT "IncompetencePlea_mode_check" CHECK (("mode" = 'PLEA') = ("briefId" IS NOT NULL)),
  ADD CONSTRAINT "IncompetencePlea_judgment_check" CHECK (
    ("judgedAt" IS NULL) = ("judgmentDate" IS NULL)
    AND ("judgedAt" IS NULL) = ("competent" IS NULL)
    AND ("judgedAt" IS NULL) = ("operative" IS NULL)
    AND ("judgedAt" IS NULL) = ("judgmentDocumentId" IS NULL)
    AND ("judgmentDate" IS NULL OR "judgmentDate" >= "raisedOn")
  );

-- The brief a plea was made in is a brief of the very file.
CREATE FUNCTION incompetence_plea_brief() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."briefId" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "Brief" b WHERE b.id = NEW."briefId" AND b."caseFileId" = NEW."caseFileId") THEN
    RAISE EXCEPTION 'IncompetencePlea_brief: the brief is of another file' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "IncompetencePlea_brief" BEFORE INSERT ON "IncompetencePlea" FOR EACH ROW EXECUTE FUNCTION incompetence_plea_brief();

-- What is written never changes, and each later step is written once (expert_step_guard, lot 4و).
CREATE TRIGGER "ProsecutionPresentation_guard" BEFORE UPDATE OR DELETE ON "ProsecutionPresentation" FOR EACH ROW EXECUTE FUNCTION expert_step_guard('{receivedAt,receivedByUserId,requestedAt,requestedDays,grantedAt,grantedDays,grantDocumentId,concludedAt,conclusionsDocumentId,concludedLate,supersededAt}');
CREATE TRIGGER "IncompetencePlea_guard" BEFORE UPDATE OR DELETE ON "IncompetencePlea" FOR EACH ROW EXECUTE FUNCTION expert_step_guard('{judgedAt,judgmentDate,competent,operative,judgmentDocumentId}');
