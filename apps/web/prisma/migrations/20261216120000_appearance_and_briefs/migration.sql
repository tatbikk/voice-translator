-- Phase 4, lot 4ب (docs/phases/phase-4.md; decision 100; questions س74 and س63; arts. 102, 103, 628 and 631): the
-- appearance of counsel and the filing of briefs.
--   - «الإدلاء بالنيابة»: the text of the power a lawyer files, signed, with the representation it opens; written once.
--     «إنهاء النيابة» by the rapporteur ends the representation with its reason, once.
--   - «إيداع مذكرة»: a draft of its author alone, then the brief, its numbered paragraphs or its PDF and its exhibits.
--     A brief not yet served, and its exhibits, are read by the court and by whoever stands for the party that filed
--     them (a new visibility of a document, PARTY_AND_COURT; its party is the document's "depositedByPartyId"). Its
--     service (lot 4ج) is the only change a brief knows, once.
--
-- Expands only: a value of an enum, nullable columns the running version never writes, new tables and their guards.
-- A value added to an enum cannot be used in the transaction that adds it: the guards compare it as text.

-- AlterEnum
ALTER TYPE "DocumentVisibility" ADD VALUE 'PARTY_AND_COURT';

-- CreateEnum
CREATE TYPE "BriefKind" AS ENUM ('REPLY', 'REJOINDER', 'POST_EXPERTISE');

-- AlterTable: the end of a representation by the rapporteur, with its reason (decision 100).
ALTER TABLE "Representation" ADD COLUMN "endedByUserId" UUID, ADD COLUMN "endReason" TEXT;

-- CreateTable
CREATE TABLE "CounselAppearance" (
    "id" UUID NOT NULL,
    "representationId" UUID NOT NULL,
    "caseFileId" UUID NOT NULL,
    "partyId" UUID NOT NULL,
    "lawyerUserId" UUID NOT NULL,
    "powerText" TEXT NOT NULL,
    "partyKey" TEXT NOT NULL,
    "filedAt" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "CounselAppearance_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "CounselAppearance_partyKey_check" CHECK ("partyKey" IN ('SUMMONS_CODE', 'ID_NUMBER'))
);
CREATE UNIQUE INDEX "CounselAppearance_representationId_key" ON "CounselAppearance"("representationId");
CREATE INDEX "CounselAppearance_caseFileId_idx" ON "CounselAppearance"("caseFileId");
ALTER TABLE "CounselAppearance" ADD CONSTRAINT "CounselAppearance_representationId_fkey" FOREIGN KEY ("representationId") REFERENCES "Representation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CounselAppearance" ADD CONSTRAINT "CounselAppearance_partyId_caseFileId_fkey" FOREIGN KEY ("partyId", "caseFileId") REFERENCES "CaseParty"("id", "caseFileId") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "BriefDraft" (
    "id" UUID NOT NULL,
    "caseFileId" UUID NOT NULL,
    "partyId" UUID NOT NULL,
    "ownerUserId" UUID NOT NULL,
    "channel" "DocumentChannel" NOT NULL,
    "kind" "BriefKind" NOT NULL,
    "paragraphs" JSONB,
    "mainStorageKey" TEXT,
    "mainSha256" CHAR(64),
    "mainByteSize" INTEGER,
    "mainMediaType" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "filedAt" TIMESTAMPTZ(3),
    CONSTRAINT "BriefDraft_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "BriefDraft_ownerUserId_caseFileId_idx" ON "BriefDraft"("ownerUserId", "caseFileId");
CREATE UNIQUE INDEX "BriefDraft_mainStorageKey_key" ON "BriefDraft"("mainStorageKey");
ALTER TABLE "BriefDraft" ADD CONSTRAINT "BriefDraft_partyId_caseFileId_fkey" FOREIGN KEY ("partyId", "caseFileId") REFERENCES "CaseParty"("id", "caseFileId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "BriefDraft" ADD CONSTRAINT "BriefDraft_ownerUserId_fkey" FOREIGN KEY ("ownerUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "BriefDraftExhibit" (
    "id" UUID NOT NULL,
    "draftId" UUID NOT NULL,
    "storageKey" TEXT NOT NULL,
    "sha256" CHAR(64) NOT NULL,
    "byteSize" INTEGER NOT NULL,
    "mediaType" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "declaredNature" "DocumentNature" NOT NULL,
    "position" INTEGER NOT NULL,
    "uploadedAt" TIMESTAMPTZ(3) NOT NULL,
    "removedAt" TIMESTAMPTZ(3),
    CONSTRAINT "BriefDraftExhibit_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "BriefDraftExhibit_storageKey_key" ON "BriefDraftExhibit"("storageKey");
CREATE INDEX "BriefDraftExhibit_draftId_idx" ON "BriefDraftExhibit"("draftId");
ALTER TABLE "BriefDraftExhibit" ADD CONSTRAINT "BriefDraftExhibit_draftId_fkey" FOREIGN KEY ("draftId") REFERENCES "BriefDraft"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "Brief" (
    "id" UUID NOT NULL,
    "caseFileId" UUID NOT NULL,
    "partyId" UUID NOT NULL,
    "draftId" UUID NOT NULL,
    "kind" "BriefKind" NOT NULL,
    "channel" "DocumentChannel" NOT NULL,
    "paragraphs" JSONB,
    "documentId" UUID,
    "filedByUserId" UUID NOT NULL,
    "filedAt" TIMESTAMPTZ(3) NOT NULL,
    "paperOriginalLocation" TEXT,
    "servedAt" TIMESTAMPTZ(3),
    CONSTRAINT "Brief_pkey" PRIMARY KEY ("id"),
    -- A brief is its numbered paragraphs, or the document it was filed as; a paper brief states where its original is.
    CONSTRAINT "Brief_content_check" CHECK ("paragraphs" IS NOT NULL OR "documentId" IS NOT NULL),
    CONSTRAINT "Brief_paper_check" CHECK (("channel"::text = 'PAPER') = ("paperOriginalLocation" IS NOT NULL))
);
CREATE UNIQUE INDEX "Brief_draftId_key" ON "Brief"("draftId");
CREATE UNIQUE INDEX "Brief_documentId_key" ON "Brief"("documentId");
CREATE INDEX "Brief_caseFileId_idx" ON "Brief"("caseFileId");
ALTER TABLE "Brief" ADD CONSTRAINT "Brief_partyId_caseFileId_fkey" FOREIGN KEY ("partyId", "caseFileId") REFERENCES "CaseParty"("id", "caseFileId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Brief" ADD CONSTRAINT "Brief_draftId_fkey" FOREIGN KEY ("draftId") REFERENCES "BriefDraft"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Brief" ADD CONSTRAINT "Brief_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AlterTable: the exhibits of a brief, and the brief filed as a document.
ALTER TABLE "Document" ADD COLUMN "briefId" UUID;
CREATE INDEX "Document_briefId_idx" ON "Document"("briefId");
ALTER TABLE "Document" ADD CONSTRAINT "Document_briefId_fkey" FOREIGN KEY ("briefId") REFERENCES "Brief"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- The text of a power is written once, never changed nor deleted.
CREATE FUNCTION counsel_appearance_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'CounselAppearance_guard: appearance % is written once', OLD."id" USING ERRCODE = 'check_violation';
END;
$$;
CREATE TRIGGER "CounselAppearance_guard" BEFORE UPDATE OR DELETE ON "CounselAppearance" FOR EACH ROW EXECUTE FUNCTION counsel_appearance_guard();

-- A representation ends once, and its end is not undone (decision 100).
CREATE FUNCTION representation_end_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."endedAt" IS NOT NULL AND (NEW."endedAt" IS DISTINCT FROM OLD."endedAt" OR NEW."endReason" IS DISTINCT FROM OLD."endReason" OR NEW."endedByUserId" IS DISTINCT FROM OLD."endedByUserId") THEN
    RAISE EXCEPTION 'Representation_end_guard: representation % ended once', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "Representation_end_guard" BEFORE UPDATE ON "Representation" FOR EACH ROW EXECUTE FUNCTION representation_end_guard();

-- A brief is written once; its service alone is set, once, and never cleared.
CREATE FUNCTION brief_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Brief_guard: brief % is never deleted', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."id", NEW."caseFileId", NEW."partyId", NEW."draftId", NEW."kind", NEW."channel", NEW."paragraphs", NEW."documentId", NEW."filedByUserId", NEW."filedAt", NEW."paperOriginalLocation")
     IS DISTINCT FROM
     (OLD."id", OLD."caseFileId", OLD."partyId", OLD."draftId", OLD."kind", OLD."channel", OLD."paragraphs", OLD."documentId", OLD."filedByUserId", OLD."filedAt", OLD."paperOriginalLocation")
     OR (OLD."servedAt" IS NOT NULL AND NEW."servedAt" IS DISTINCT FROM OLD."servedAt") THEN
    RAISE EXCEPTION 'Brief_guard: brief % changes only by its service, once', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "Brief_guard" BEFORE UPDATE OR DELETE ON "Brief" FOR EACH ROW EXECUTE FUNCTION brief_guard();

-- A document's brief is set once, on its filing; a document of a brief not yet served is read by the party that filed
-- it and the court, so it names that party; it opens to the whole file only (lot 4ج), never closes again.
CREATE FUNCTION document_brief_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD."briefId" IS NOT NULL AND NEW."briefId" IS DISTINCT FROM OLD."briefId" THEN
    RAISE EXCEPTION 'Document_brief_guard: the brief of document % never changes', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."visibility"::text = 'PARTY_AND_COURT' AND NEW."depositedByPartyId" IS NULL THEN
    RAISE EXCEPTION 'Document_brief_guard: document % names no party that filed it', NEW."id" USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD."visibility"::text = 'PARTY_AND_COURT' AND NEW."visibility"::text NOT IN ('PARTY_AND_COURT', 'CASE') THEN
    RAISE EXCEPTION 'Document_brief_guard: document % opens to the whole file only', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD."visibility"::text <> 'PARTY_AND_COURT' AND NEW."visibility"::text = 'PARTY_AND_COURT' THEN
    RAISE EXCEPTION 'Document_brief_guard: document % never closes to its party', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "Document_brief_guard" BEFORE INSERT OR UPDATE ON "Document" FOR EACH ROW EXECUTE FUNCTION document_brief_guard();
