-- Phase 4, lot 4هـ: «فضاء الخبير» (arts. 119, 120, 124 to 127, 625 and 631; س47, س65, س66 and س75).
--   - Investigation: the expert's acceptance and refusal with their signed records; the mission the rapporteur served on
--     him, with the documents and the briefs it opens to him and no other; a shorter notice authorized for urgency; the
--     first minutes; the raise of his fees he asked for. Each written once (trigger Investigation_guard).
--   - ExpertSession: a meeting the expert summoned the parties to, superseded or minuted once (trigger ExpertSession_guard).
--   - ExpertReportDraft and ExpertReportAnnex: the report he drafts, his alone. ExpertReport: the report deposited, written
--     once, never changed nor deleted (trigger ExpertReport_guard).
--
-- Expands only: new tables, and columns with defaults or nullable that the running version never reads.

-- AlterTable
ALTER TABLE "Investigation" ADD COLUMN     "acceptanceDocumentId" UUID,
ADD COLUMN     "declineDocumentId" UUID,
ADD COLUMN     "declineReason" TEXT,
ADD COLUMN     "feeRaiseCents" BIGINT,
ADD COLUMN     "feeRaiseDocumentId" UUID,
ADD COLUMN     "feeRaiseReason" TEXT,
ADD COLUMN     "feeRaiseRequestedAt" TIMESTAMPTZ(3),
ADD COLUMN     "minutesFiledAt" TIMESTAMPTZ(3),
ADD COLUMN     "missionBriefIds" UUID[] DEFAULT ARRAY[]::UUID[],
ADD COLUMN     "missionDocumentId" UUID,
ADD COLUMN     "missionDocumentIds" UUID[] DEFAULT ARRAY[]::UUID[],
ADD COLUMN     "missionNotifiedAt" TIMESTAMPTZ(3),
ADD COLUMN     "shortNoticeAt" TIMESTAMPTZ(3),
ADD COLUMN     "shortNoticeDocumentId" UUID;

-- CreateTable
CREATE TABLE "ExpertSession" (
    "id" UUID NOT NULL,
    "investigationId" UUID NOT NULL,
    "caseFileId" UUID NOT NULL,
    "meetingAt" TIMESTAMPTZ(3) NOT NULL,
    "place" TEXT NOT NULL,
    "shortNotice" BOOLEAN NOT NULL DEFAULT false,
    "summonsDocumentId" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL,
    "supersededAt" TIMESTAMPTZ(3),
    "minutesFiledAt" TIMESTAMPTZ(3),
    "minutesDocumentId" UUID,
    "minutesRecordId" UUID,
    "conciliation" TEXT,
    "attendedPartyIds" UUID[] DEFAULT ARRAY[]::UUID[],
    "attendedCounselPartyIds" UUID[] DEFAULT ARRAY[]::UUID[],

    CONSTRAINT "ExpertSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ExpertReportDraft" (
    "id" UUID NOT NULL,
    "caseFileId" UUID NOT NULL,
    "investigationId" UUID NOT NULL,
    "ownerUserId" UUID NOT NULL,
    "paragraphs" JSONB,
    "mainStorageKey" TEXT,
    "mainSha256" CHAR(64),
    "mainByteSize" INTEGER,
    "mainMediaType" TEXT,
    "storedBytes" BIGINT NOT NULL DEFAULT 0,
    "storedAnnexes" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMPTZ(3) NOT NULL,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "filedAt" TIMESTAMPTZ(3),

    CONSTRAINT "ExpertReportDraft_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ExpertReportAnnex" (
    "id" UUID NOT NULL,
    "draftId" UUID NOT NULL,
    "storageKey" TEXT NOT NULL,
    "sha256" CHAR(64) NOT NULL,
    "byteSize" INTEGER NOT NULL,
    "mediaType" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "uploadedAt" TIMESTAMPTZ(3) NOT NULL,
    "removedAt" TIMESTAMPTZ(3),

    CONSTRAINT "ExpertReportAnnex_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ExpertReport" (
    "id" UUID NOT NULL,
    "investigationId" UUID NOT NULL,
    "caseFileId" UUID NOT NULL,
    "draftId" UUID NOT NULL,
    "paragraphs" JSONB,
    "documentId" UUID,
    "recordDocumentId" UUID NOT NULL,
    "annexDocumentIds" UUID[] DEFAULT ARRAY[]::UUID[],
    "minutesDocumentIds" UUID[] DEFAULT ARRAY[]::UUID[],
    "filedByUserId" UUID NOT NULL,
    "filedAt" TIMESTAMPTZ(3) NOT NULL,
    "late" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "ExpertReport_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ExpertSession_summonsDocumentId_key" ON "ExpertSession"("summonsDocumentId");

-- CreateIndex
CREATE UNIQUE INDEX "ExpertSession_minutesDocumentId_key" ON "ExpertSession"("minutesDocumentId");

-- CreateIndex
CREATE UNIQUE INDEX "ExpertSession_minutesRecordId_key" ON "ExpertSession"("minutesRecordId");

-- CreateIndex
CREATE INDEX "ExpertSession_investigationId_idx" ON "ExpertSession"("investigationId");

-- CreateIndex
CREATE INDEX "ExpertSession_caseFileId_idx" ON "ExpertSession"("caseFileId");

-- CreateIndex
CREATE UNIQUE INDEX "ExpertReportDraft_mainStorageKey_key" ON "ExpertReportDraft"("mainStorageKey");

-- CreateIndex
CREATE INDEX "ExpertReportDraft_investigationId_ownerUserId_idx" ON "ExpertReportDraft"("investigationId", "ownerUserId");

-- CreateIndex
CREATE UNIQUE INDEX "ExpertReportAnnex_storageKey_key" ON "ExpertReportAnnex"("storageKey");

-- CreateIndex
CREATE INDEX "ExpertReportAnnex_draftId_idx" ON "ExpertReportAnnex"("draftId");

-- CreateIndex
CREATE UNIQUE INDEX "ExpertReport_draftId_key" ON "ExpertReport"("draftId");

-- CreateIndex
CREATE UNIQUE INDEX "ExpertReport_documentId_key" ON "ExpertReport"("documentId");

-- CreateIndex
CREATE UNIQUE INDEX "ExpertReport_recordDocumentId_key" ON "ExpertReport"("recordDocumentId");

-- CreateIndex
CREATE INDEX "ExpertReport_investigationId_idx" ON "ExpertReport"("investigationId");

-- CreateIndex
CREATE INDEX "ExpertReport_caseFileId_idx" ON "ExpertReport"("caseFileId");

-- CreateIndex
CREATE UNIQUE INDEX "Investigation_acceptanceDocumentId_key" ON "Investigation"("acceptanceDocumentId");

-- CreateIndex
CREATE UNIQUE INDEX "Investigation_declineDocumentId_key" ON "Investigation"("declineDocumentId");

-- CreateIndex
CREATE UNIQUE INDEX "Investigation_missionDocumentId_key" ON "Investigation"("missionDocumentId");

-- CreateIndex
CREATE UNIQUE INDEX "Investigation_shortNoticeDocumentId_key" ON "Investigation"("shortNoticeDocumentId");

-- CreateIndex
CREATE UNIQUE INDEX "Investigation_feeRaiseDocumentId_key" ON "Investigation"("feeRaiseDocumentId");

-- AddForeignKey
ALTER TABLE "Investigation" ADD CONSTRAINT "Investigation_acceptanceDocumentId_fkey" FOREIGN KEY ("acceptanceDocumentId") REFERENCES "Document"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Investigation" ADD CONSTRAINT "Investigation_declineDocumentId_fkey" FOREIGN KEY ("declineDocumentId") REFERENCES "Document"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Investigation" ADD CONSTRAINT "Investigation_missionDocumentId_fkey" FOREIGN KEY ("missionDocumentId") REFERENCES "Document"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Investigation" ADD CONSTRAINT "Investigation_shortNoticeDocumentId_fkey" FOREIGN KEY ("shortNoticeDocumentId") REFERENCES "Document"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Investigation" ADD CONSTRAINT "Investigation_feeRaiseDocumentId_fkey" FOREIGN KEY ("feeRaiseDocumentId") REFERENCES "Document"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExpertSession" ADD CONSTRAINT "ExpertSession_investigationId_fkey" FOREIGN KEY ("investigationId") REFERENCES "Investigation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExpertSession" ADD CONSTRAINT "ExpertSession_caseFileId_fkey" FOREIGN KEY ("caseFileId") REFERENCES "CaseFile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExpertSession" ADD CONSTRAINT "ExpertSession_summonsDocumentId_fkey" FOREIGN KEY ("summonsDocumentId") REFERENCES "Document"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExpertSession" ADD CONSTRAINT "ExpertSession_minutesDocumentId_fkey" FOREIGN KEY ("minutesDocumentId") REFERENCES "Document"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExpertSession" ADD CONSTRAINT "ExpertSession_minutesRecordId_fkey" FOREIGN KEY ("minutesRecordId") REFERENCES "Document"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExpertReportDraft" ADD CONSTRAINT "ExpertReportDraft_ownerUserId_fkey" FOREIGN KEY ("ownerUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExpertReportAnnex" ADD CONSTRAINT "ExpertReportAnnex_draftId_fkey" FOREIGN KEY ("draftId") REFERENCES "ExpertReportDraft"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExpertReport" ADD CONSTRAINT "ExpertReport_investigationId_fkey" FOREIGN KEY ("investigationId") REFERENCES "Investigation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExpertReport" ADD CONSTRAINT "ExpertReport_caseFileId_fkey" FOREIGN KEY ("caseFileId") REFERENCES "CaseFile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExpertReport" ADD CONSTRAINT "ExpertReport_draftId_fkey" FOREIGN KEY ("draftId") REFERENCES "ExpertReportDraft"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExpertReport" ADD CONSTRAINT "ExpertReport_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExpertReport" ADD CONSTRAINT "ExpertReport_recordDocumentId_fkey" FOREIGN KEY ("recordDocumentId") REFERENCES "Document"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A mission is accepted or declined, never both; what each act wrote comes whole.
ALTER TABLE "Investigation" ADD CONSTRAINT "Investigation_mission_answer_once" CHECK ("acceptedAt" IS NULL OR "declinedAt" IS NULL) NOT VALID;
ALTER TABLE "Investigation" ADD CONSTRAINT "Investigation_mission_with_order" CHECK (("missionNotifiedAt" IS NULL) = ("missionDocumentId" IS NULL));
ALTER TABLE "Investigation" ADD CONSTRAINT "Investigation_mission_documents_served" CHECK ("missionNotifiedAt" IS NOT NULL OR (cardinality("missionDocumentIds") = 0 AND cardinality("missionBriefIds") = 0));
ALTER TABLE "Investigation" ADD CONSTRAINT "Investigation_short_notice_with_order" CHECK (("shortNoticeAt" IS NULL) = ("shortNoticeDocumentId" IS NULL));
ALTER TABLE "Investigation" ADD CONSTRAINT "Investigation_fee_raise_whole" CHECK (
  ("feeRaiseRequestedAt" IS NULL) = ("feeRaiseCents" IS NULL) AND ("feeRaiseRequestedAt" IS NULL) = ("feeRaiseReason" IS NULL) AND ("feeRaiseCents" IS NULL OR "feeRaiseCents" > 0)
);

-- What the order wrote never changes; what follows it is written once (lot 4د), and so is the expert's mission (lot 4هـ).
CREATE OR REPLACE FUNCTION investigation_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."orderDocumentId" IS NOT NULL AND (NEW."id", NEW."caseFileId", NEW."kind", NEW."source", NEW."requestedByPartyId", NEW."points", NEW."orderDocumentId",
       NEW."judgmentDate", NEW."expertRollEntryId", NEW."expertUserId", NEW."depositAmountCents", NEW."depositPartyId", NEW."legalAidGrantId", NEW."createdAt")
     IS DISTINCT FROM
     (OLD."id", OLD."caseFileId", OLD."kind", OLD."source", OLD."requestedByPartyId", OLD."points", OLD."orderDocumentId",
       OLD."judgmentDate", OLD."expertRollEntryId", OLD."expertUserId", OLD."depositAmountCents", OLD."depositPartyId", OLD."legalAidGrantId", OLD."createdAt") THEN
    RAISE EXCEPTION 'Investigation_guard: the order of investigation % never changes', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  IF (OLD."depositDueFrom" IS NOT NULL AND NEW."depositDueFrom" IS DISTINCT FROM OLD."depositDueFrom")
     OR (OLD."depositedAt" IS NOT NULL AND NEW."depositedAt" IS DISTINCT FROM OLD."depositedAt")
     OR (OLD."depositPaymentId" IS NOT NULL AND NEW."depositPaymentId" IS DISTINCT FROM OLD."depositPaymentId")
     OR (OLD."otherDepositPartyId" IS NOT NULL AND NEW."otherDepositPartyId" IS DISTINCT FROM OLD."otherDepositPartyId")
     OR (OLD."abandonedAt" IS NOT NULL AND NEW."abandonedAt" IS DISTINCT FROM OLD."abandonedAt")
     OR (OLD."withdrawnAt" IS NOT NULL AND NEW."withdrawnAt" IS DISTINCT FROM OLD."withdrawnAt")
     OR (OLD."heldAt" IS NOT NULL AND NEW."heldAt" IS DISTINCT FROM OLD."heldAt")
     OR (OLD."heldOn" IS NOT NULL AND NEW."heldOn" IS DISTINCT FROM OLD."heldOn")
     OR (OLD."endDocumentId" IS NOT NULL AND NEW."endDocumentId" IS DISTINCT FROM OLD."endDocumentId") THEN
    RAISE EXCEPTION 'Investigation_guard: investigation % is deposited, authorized and ended once', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  IF (OLD."acceptedAt" IS NOT NULL AND (NEW."acceptedAt", NEW."acceptanceDocumentId") IS DISTINCT FROM (OLD."acceptedAt", OLD."acceptanceDocumentId"))
     OR (OLD."declinedAt" IS NOT NULL AND (NEW."declinedAt", NEW."declineReason", NEW."declineDocumentId") IS DISTINCT FROM (OLD."declinedAt", OLD."declineReason", OLD."declineDocumentId"))
     OR (OLD."missionNotifiedAt" IS NOT NULL AND (NEW."missionNotifiedAt", NEW."missionDocumentId", NEW."missionDocumentIds", NEW."missionBriefIds")
           IS DISTINCT FROM (OLD."missionNotifiedAt", OLD."missionDocumentId", OLD."missionDocumentIds", OLD."missionBriefIds"))
     OR (OLD."shortNoticeAt" IS NOT NULL AND (NEW."shortNoticeAt", NEW."shortNoticeDocumentId") IS DISTINCT FROM (OLD."shortNoticeAt", OLD."shortNoticeDocumentId"))
     OR (OLD."partiesSummonedAt" IS NOT NULL AND NEW."partiesSummonedAt" IS DISTINCT FROM OLD."partiesSummonedAt")
     OR (OLD."minutesFiledAt" IS NOT NULL AND NEW."minutesFiledAt" IS DISTINCT FROM OLD."minutesFiledAt")
     OR (OLD."feeRaiseRequestedAt" IS NOT NULL AND (NEW."feeRaiseRequestedAt", NEW."feeRaiseCents", NEW."feeRaiseReason", NEW."feeRaiseDocumentId")
           IS DISTINCT FROM (OLD."feeRaiseRequestedAt", OLD."feeRaiseCents", OLD."feeRaiseReason", OLD."feeRaiseDocumentId"))
     OR (OLD."reportDepositedAt" IS NOT NULL AND (NEW."reportDepositedAt", NEW."reportDocumentId") IS DISTINCT FROM (OLD."reportDepositedAt", OLD."reportDocumentId")) THEN
    RAISE EXCEPTION 'Investigation_guard: the mission of investigation % is answered, served and carried out once', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

-- A meeting never changes: it is superseded by a later summons, or its minutes are filed, one of them, once.
ALTER TABLE "ExpertSession" ADD CONSTRAINT "ExpertSession_minutes_whole" CHECK (
  ("minutesFiledAt" IS NULL) = ("minutesDocumentId" IS NULL) AND ("minutesFiledAt" IS NULL) = ("minutesRecordId" IS NULL) AND ("minutesFiledAt" IS NULL) = ("conciliation" IS NULL)
);
ALTER TABLE "ExpertSession" ADD CONSTRAINT "ExpertSession_one_outcome" CHECK ("minutesFiledAt" IS NULL OR "supersededAt" IS NULL);
ALTER TABLE "ExpertSession" ADD CONSTRAINT "ExpertSession_conciliation" CHECK ("conciliation" IS NULL OR "conciliation" IN ('RECONCILED', 'NOT_RECONCILED'));
-- One meeting under way per mission.
CREATE UNIQUE INDEX "ExpertSession_one_open_per_mission" ON "ExpertSession"("investigationId") WHERE "supersededAt" IS NULL AND "minutesFiledAt" IS NULL;
CREATE FUNCTION expert_session_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'ExpertSession_guard: meeting % is never deleted', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."id", NEW."investigationId", NEW."caseFileId", NEW."meetingAt", NEW."place", NEW."shortNotice", NEW."summonsDocumentId", NEW."createdAt")
     IS DISTINCT FROM
     (OLD."id", OLD."investigationId", OLD."caseFileId", OLD."meetingAt", OLD."place", OLD."shortNotice", OLD."summonsDocumentId", OLD."createdAt")
     OR (OLD."supersededAt" IS NOT NULL AND NEW."supersededAt" IS DISTINCT FROM OLD."supersededAt")
     OR (OLD."minutesFiledAt" IS NOT NULL AND (NEW."minutesFiledAt", NEW."minutesDocumentId", NEW."minutesRecordId", NEW."conciliation", NEW."attendedPartyIds", NEW."attendedCounselPartyIds")
           IS DISTINCT FROM (OLD."minutesFiledAt", OLD."minutesDocumentId", OLD."minutesRecordId", OLD."conciliation", OLD."attendedPartyIds", OLD."attendedCounselPartyIds")) THEN
    RAISE EXCEPTION 'ExpertSession_guard: meeting % is superseded or minuted once, and never changes', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "ExpertSession_guard" BEFORE UPDATE OR DELETE ON "ExpertSession" FOR EACH ROW EXECUTE FUNCTION expert_session_guard();

-- A report holds a text or a PDF, and is written once.
ALTER TABLE "ExpertReport" ADD CONSTRAINT "ExpertReport_text_or_file" CHECK (("paragraphs" IS NULL) <> ("documentId" IS NULL));
CREATE FUNCTION expert_report_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'ExpertReport_guard: report % never changes', OLD."id" USING ERRCODE = 'check_violation';
END;
$$;
CREATE TRIGGER "ExpertReport_guard" BEFORE UPDATE OR DELETE ON "ExpertReport" FOR EACH ROW EXECUTE FUNCTION expert_report_guard();
