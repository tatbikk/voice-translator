-- Decision 115, lot 2 (docs/phases/phase-2.md, «إعادة ضبط المرحلة على التصور»;
-- docs/security/phase-2-memo.md, rows 30 to 33): the lawyer signs an electronic
-- draft before «أداء الرسوم القضائية», and the payment that succeeds registers the
-- file. The signature is an act of its own, kept here with the digest of what it
-- is bound to, until the file's circle is built from it at registration.
-- A new table only: no column of an existing table changes and no enum gains a
-- value, so the previous version of the code, still running during the
-- deployment, reads and writes as before (findings V-01); it never reads this table.

-- CreateTable
CREATE TABLE "FilingSignature" (
    "id" UUID NOT NULL,
    "draftId" UUID NOT NULL,
    "filingDocumentId" UUID NOT NULL,
    "documentSha256" CHAR(64) NOT NULL,
    "bindingDigest" CHAR(64) NOT NULL,
    "binding" JSONB NOT NULL,
    "circleId" UUID NOT NULL,
    "signerUserId" UUID NOT NULL,
    "signerRoleAssignmentId" UUID NOT NULL,
    "signerRole" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "providerRef" TEXT NOT NULL,
    "signedAt" TIMESTAMPTZ(3) NOT NULL,
    "voidedAt" TIMESTAMPTZ(3),
    "voidReason" TEXT,
    "caseFileId" UUID,

    CONSTRAINT "FilingSignature_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "FilingSignature_circleId_key" ON "FilingSignature"("circleId");

-- CreateIndex
CREATE INDEX "FilingSignature_draftId_idx" ON "FilingSignature"("draftId");

-- AddForeignKey
ALTER TABLE "FilingSignature" ADD CONSTRAINT "FilingSignature_draftId_fkey" FOREIGN KEY ("draftId") REFERENCES "FilingDraft"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FilingSignature" ADD CONSTRAINT "FilingSignature_filingDocumentId_fkey" FOREIGN KEY ("filingDocumentId") REFERENCES "FilingDocument"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FilingSignature" ADD CONSTRAINT "FilingSignature_signerUserId_fkey" FOREIGN KEY ("signerUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FilingSignature" ADD CONSTRAINT "FilingSignature_caseFileId_fkey" FOREIGN KEY ("caseFileId") REFERENCES "CaseFile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Protections (memo rows 31 to 33).

-- At most one signature of a draft is not voided: signing again voids the earlier one first.
CREATE UNIQUE INDEX "FilingSignature_draftId_standing_key" ON "FilingSignature"("draftId") WHERE "voidedAt" IS NULL;

-- A voiding carries its reason, and a voided signature registers nothing.
ALTER TABLE "FilingSignature" ADD CONSTRAINT "FilingSignature_void_check" CHECK (
  ("voidedAt" IS NULL AND "voidReason" IS NULL)
  OR ("voidedAt" IS NOT NULL AND "voidReason" IS NOT NULL AND "voidReason" IN ('DRAFT_CHANGED', 'SUPERSEDED') AND "caseFileId" IS NULL)
);

-- A signature is never deleted, and changes only by its voiding or by its link to
-- the file it registered, each once, from nothing: what the provider signed and
-- what it is bound to stay as they were recorded.
CREATE OR REPLACE FUNCTION filing_signature_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'filing signatures are never deleted' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF (to_jsonb(NEW) - ARRAY['voidedAt', 'voidReason', 'caseFileId']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['voidedAt', 'voidReason', 'caseFileId']) THEN
    RAISE EXCEPTION 'a filing signature changes only by its voiding or its link to the file' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."voidedAt" IS NOT NULL AND (NEW."voidedAt" IS DISTINCT FROM OLD."voidedAt" OR NEW."voidReason" IS DISTINCT FROM OLD."voidReason") THEN
    RAISE EXCEPTION 'a filing signature is voided once' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."caseFileId" IS NOT NULL AND (NEW."caseFileId" IS DISTINCT FROM OLD."caseFileId" OR NEW."voidedAt" IS NOT NULL) THEN
    RAISE EXCEPTION 'a filing signature is linked to its file once' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION filing_signature_no_truncate() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'filing signatures are never emptied' USING ERRCODE = 'insufficient_privilege';
END;
$$;

CREATE TRIGGER filing_signature_guard BEFORE UPDATE OR DELETE ON "FilingSignature" FOR EACH ROW EXECUTE FUNCTION filing_signature_guard();
CREATE TRIGGER filing_signature_no_truncate BEFORE TRUNCATE ON "FilingSignature" FOR EACH STATEMENT EXECUTE FUNCTION filing_signature_no_truncate();
