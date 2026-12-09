-- Phase 3, lot 5د (docs/phases/phase-3.md; art. 629; L4D-S2, L4D-C7). The deposit in the electronic account:
--   - a document may be addressed to one party (its summons, which carries its code; the service copy of its
--     warning): visibility ADDRESSEE, seen by the court and whoever stands for that party. The party it is addressed
--     to is written once and never changes; a document of visibility ADDRESSEE always names it;
--   - a receipt notice says whether it is provisional (an account that is not a lawyer's professional account:
--     open question 2) and keeps the notice the worker prints, once; it is never changed otherwise nor erased;
--   - the key of a request (ActRequest) is kept with the act's result, under the file's lock: written once.
--
-- Expands only: a value added to an enum, nullable columns, a defaulted boolean and a new table. The running
-- version writes none of them.

ALTER TYPE "DocumentVisibility" ADD VALUE IF NOT EXISTS 'ADDRESSEE' BEFORE 'PANEL';

ALTER TABLE "Document" ADD COLUMN "addresseePartyId" UUID;
ALTER TABLE "Document" ADD CONSTRAINT "Document_addresseePartyId_fkey"
  FOREIGN KEY ("addresseePartyId", "caseFileId") REFERENCES "CaseParty"("id", "caseFileId") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "Document_addresseePartyId_idx" ON "Document"("addresseePartyId");

CREATE FUNCTION document_addressee_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."addresseePartyId" IS NOT NULL AND NEW."addresseePartyId" IS DISTINCT FROM OLD."addresseePartyId" THEN
    RAISE EXCEPTION 'Document_addressee_guard: the party document % is addressed to never changes', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."visibility"::text = 'ADDRESSEE' AND NEW."addresseePartyId" IS NULL THEN
    RAISE EXCEPTION 'Document_addressee_guard: document % is addressed to no party', NEW."id" USING ERRCODE = 'check_violation';
  END IF;
  -- A document addressed to its party stays so; a summons, which carries its code, never opens to the whole file.
  IF TG_OP = 'UPDATE' AND OLD."visibility"::text = 'ADDRESSEE' AND NEW."visibility"::text <> 'ADDRESSEE' THEN
    RAISE EXCEPTION 'Document_addressee_guard: document % stays addressed to its party', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."docType" IN ('SUMMONS', 'SUMMONS_COPY') AND NEW."visibility"::text = 'CASE' THEN
    RAISE EXCEPTION 'Document_addressee_guard: summons % is never open to the whole file', NEW."id" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "Document_addressee_guard"
  BEFORE INSERT OR UPDATE ON "Document"
  FOR EACH ROW EXECUTE FUNCTION document_addressee_guard();

ALTER TABLE "ReceiptNotice"
  ADD COLUMN "provisional" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "documentId" UUID;
ALTER TABLE "ReceiptNotice" ADD CONSTRAINT "ReceiptNotice_documentId_fkey"
  FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE UNIQUE INDEX "ReceiptNotice_documentId_key" ON "ReceiptNotice"("documentId");

CREATE FUNCTION receipt_notice_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'ReceiptNotice_guard: receipt notice % is never erased', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."id" IS DISTINCT FROM OLD."id" OR NEW."envelopeId" IS DISTINCT FROM OLD."envelopeId" OR NEW."issuedAt" IS DISTINCT FROM OLD."issuedAt"
     OR NEW."provisional" IS DISTINCT FROM OLD."provisional" OR OLD."documentId" IS NOT NULL THEN
    RAISE EXCEPTION 'ReceiptNotice_guard: receipt notice % is written once, its printed notice once', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "ReceiptNotice_guard"
  BEFORE UPDATE OR DELETE ON "ReceiptNotice"
  FOR EACH ROW EXECUTE FUNCTION receipt_notice_guard();

CREATE TABLE "ActRequest" (
  "key" UUID NOT NULL,
  "caseFileId" UUID NOT NULL,
  "action" TEXT NOT NULL,
  "userId" UUID NOT NULL,
  "result" JSONB NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "ActRequest_pkey" PRIMARY KEY ("key")
);
ALTER TABLE "ActRequest" ADD CONSTRAINT "ActRequest_caseFileId_fkey" FOREIGN KEY ("caseFileId") REFERENCES "CaseFile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ActRequest" ADD CONSTRAINT "ActRequest_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "ActRequest_caseFileId_idx" ON "ActRequest"("caseFileId");

-- An envelope's channel is the one it was dispatched by: a ready warning to an account that no longer receives
-- service is sent by the law's channel at «تنفيذ» (F3-04), never once dispatched.
CREATE FUNCTION envelope_channel_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."dispatchedAt" IS NOT NULL AND NEW."channel" IS DISTINCT FROM OLD."channel" THEN
    RAISE EXCEPTION 'Envelope_channel_guard: envelope % was dispatched by its channel', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "Envelope_channel_guard"
  BEFORE UPDATE ON "Envelope"
  FOR EACH ROW EXECUTE FUNCTION envelope_channel_guard();
