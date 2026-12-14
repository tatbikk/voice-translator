-- Phase 3, lot 6ج (docs/phases/phase-3.md; arts. 85, 86 and 610; decision 105; F3-23):
--   - the simulated database of the national identity card is a registry of its own, written by the owner only;
--   - an envelope's deemed service (the tenth day after a refusal, art. 85) is written once;
--   - a receipt notice keeps the kind of account it was issued in, written with it (F3-23).
--
-- Expands only: an enum value, a nullable column, a new guard on a column the running version never writes.

ALTER TYPE "RegistryKind" ADD VALUE IF NOT EXISTS 'NATIONAL_ID';

ALTER TABLE "ReceiptNotice" ADD COLUMN "accountKind" TEXT;
ALTER TABLE "ReceiptNotice" ADD CONSTRAINT "ReceiptNotice_accountKind_check"
  CHECK ("accountKind" IS NULL OR "accountKind" IN ('COUNSEL_ACCOUNT', 'LITIGANT_ACCOUNT', 'INSTITUTION_ACCOUNT'));

CREATE OR REPLACE FUNCTION receipt_notice_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'ReceiptNotice_guard: receipt notice % is never erased', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."id" IS DISTINCT FROM OLD."id" OR NEW."envelopeId" IS DISTINCT FROM OLD."envelopeId" OR NEW."issuedAt" IS DISTINCT FROM OLD."issuedAt"
     OR NEW."provisional" IS DISTINCT FROM OLD."provisional" OR NEW."accountKind" IS DISTINCT FROM OLD."accountKind" OR OLD."documentId" IS NOT NULL THEN
    RAISE EXCEPTION 'ReceiptNotice_guard: receipt notice % is written once, its printed notice once', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION envelope_deemed_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."deemedServedAt" IS NOT NULL AND NEW."deemedServedAt" IS DISTINCT FROM OLD."deemedServedAt" THEN
    RAISE EXCEPTION 'Envelope_deemed_guard: the deemed service of envelope % is written once', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."deemedServedAt" IS NOT NULL AND OLD."deemedServedAt" IS NULL AND NEW."status"::text <> 'REFUSED' THEN
    RAISE EXCEPTION 'Envelope_deemed_guard: envelope % is deemed served only after a refusal', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "Envelope_deemed_guard"
  BEFORE UPDATE OF "deemedServedAt" ON "Envelope"
  FOR EACH ROW EXECUTE FUNCTION envelope_deemed_guard();
