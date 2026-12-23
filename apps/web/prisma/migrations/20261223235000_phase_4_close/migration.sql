-- Phase 4, lot 4ل (docs/phases/phase-4.md; docs/security/findings.md), what the application already refuses, kept by the
-- database as well:
--   - F4-05: a superseded envelope is never served, deemed served nor given an outcome;
--   - F4-12: a document of a brief opens to the whole file only once that brief is served, never one filed after the case was
--     declared ready (art. 106, para. 2);
--   - F4-25: an order to complete a fee is met by a payment of its own file, party, sum and purpose, that succeeded.
--
-- Guards only: each reads the change being written, and no row already written is touched.

CREATE FUNCTION envelope_superseded_effect() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."supersededAt" IS NOT NULL AND (
       (NEW."status" IS DISTINCT FROM OLD."status" AND NEW."status"::text IN ('SERVED', 'REFUSED', 'FAILED_UNKNOWN', 'FAILED_MOVED'))
    OR (NEW."servedAt" IS DISTINCT FROM OLD."servedAt" AND NEW."servedAt" IS NOT NULL)
    OR (NEW."deemedServedAt" IS DISTINCT FROM OLD."deemedServedAt" AND NEW."deemedServedAt" IS NOT NULL)
  ) THEN
    RAISE EXCEPTION 'Envelope_superseded_effect: superseded envelope % has no effect', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "Envelope_superseded_effect" BEFORE UPDATE ON "Envelope" FOR EACH ROW EXECUTE FUNCTION envelope_superseded_effect();

-- The main document of a brief is named by the brief, its exhibits name it.
CREATE FUNCTION document_brief_opening() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM "Brief" b WHERE (b.id = NEW."briefId" OR b."documentId" = NEW."id") AND (b."servedAt" IS NULL OR b."filedAfterReady")) THEN
    RAISE EXCEPTION 'Document_brief_guard: document % opens with the service of its brief', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "Document_brief_opening" BEFORE UPDATE OF "visibility" ON "Document" FOR EACH ROW
  WHEN (OLD."visibility"::text = 'PARTY_AND_COURT' AND NEW."visibility"::text = 'CASE') EXECUTE FUNCTION document_brief_opening();

CREATE FUNCTION preparation_order_payment() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "Payment" p WHERE p.id = NEW."paymentId" AND p."caseFileId" = NEW."caseFileId" AND p."payerPartyId" = NEW."partyId"
      AND p."amountCents" = NEW."amountCents" AND p."purpose" = 'COURT_FEE_COMPLETION' AND p."status"::text = 'SUCCEEDED') THEN
    RAISE EXCEPTION 'PreparationOrder_payment: the payment is not that of order %', NEW."id" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "PreparationOrder_payment" BEFORE INSERT OR UPDATE OF "paymentId" ON "PreparationOrder" FOR EACH ROW
  WHEN (NEW."paymentId" IS NOT NULL) EXECUTE FUNCTION preparation_order_payment();
