-- Phase 4, lot 4ج: «تبليغ المذكرة», «منح أجل للتعقيب», the month counter and «اعتبار القضية جاهزة» (decision 103; arts. 6,
-- 103, 104 and 106; س74 and س105).
--   - Brief: the signed order that served it, written with its service, once; and whether it was filed after the case
--     was declared ready (art. 106, paras. 2 and 3), written on its insertion only.
--   - TimeLimit: the moment the lapse of the month counter was told (art. 104, para. 3), once.
--
-- Expands only: columns with defaults or nullable that the running version never reads, and a guard replaced.

-- AlterTable
ALTER TABLE "Brief" ADD COLUMN "serviceDocumentId" UUID, ADD COLUMN "filedAfterReady" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Brief" ADD CONSTRAINT "Brief_serviceDocumentId_fkey" FOREIGN KEY ("serviceDocumentId") REFERENCES "Document"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE UNIQUE INDEX "Brief_serviceDocumentId_key" ON "Brief"("serviceDocumentId");
-- A brief filed after the case was declared ready is never served (art. 106, para. 2).
ALTER TABLE "Brief" ADD CONSTRAINT "Brief_after_ready_never_served" CHECK (NOT ("filedAfterReady" AND "servedAt" IS NOT NULL));
-- Its service and its order are written together.
ALTER TABLE "Brief" ADD CONSTRAINT "Brief_service_with_order" CHECK (("servedAt" IS NULL) = ("serviceDocumentId" IS NULL));

ALTER TABLE "TimeLimit" ADD COLUMN "lapseToldAt" TIMESTAMPTZ(3);

-- The file of a brief, by its own key besides the party's of the same file (the lists read the briefs of a file).
ALTER TABLE "Brief" ADD CONSTRAINT "Brief_caseFileId_fkey" FOREIGN KEY ("caseFileId") REFERENCES "CaseFile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE OR REPLACE FUNCTION brief_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Brief_guard: brief % is never deleted', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."id", NEW."caseFileId", NEW."partyId", NEW."draftId", NEW."kind", NEW."channel", NEW."paragraphs", NEW."documentId", NEW."filedByUserId", NEW."filedAt", NEW."paperOriginalLocation", NEW."filedAfterReady")
     IS DISTINCT FROM
     (OLD."id", OLD."caseFileId", OLD."partyId", OLD."draftId", OLD."kind", OLD."channel", OLD."paragraphs", OLD."documentId", OLD."filedByUserId", OLD."filedAt", OLD."paperOriginalLocation", OLD."filedAfterReady")
     OR (OLD."servedAt" IS NOT NULL AND NEW."servedAt" IS DISTINCT FROM OLD."servedAt")
     OR (OLD."serviceDocumentId" IS NOT NULL AND NEW."serviceDocumentId" IS DISTINCT FROM OLD."serviceDocumentId") THEN
    RAISE EXCEPTION 'Brief_guard: brief % changes only by its service, once', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
