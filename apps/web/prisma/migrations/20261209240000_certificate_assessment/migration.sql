-- Phase 3, lot 6ب-2 (docs/phases/phase-3.md; art. 85; decision 142, the owner's). The certificate of delivery is filed
-- as its scan, and the judge rapporteur draws its effect:
--   - an envelope whose certificate is filed and whose effect is not drawn yet is «CERTIFICATE_FILED»;
--   - a certificate keeps the date of the bailiff's act and the note he wrote on it, and, once the rapporteur drew its
--     effect, its outcome, the date it runs from, who drew it and when, each written once (the guard); its other
--     columns never change.
--
-- Expands only: an enum value, nullable columns, NOT NULL dropped. The running version writes none of them.

ALTER TYPE "EnvelopeStatus" ADD VALUE IF NOT EXISTS 'CERTIFICATE_FILED';

ALTER TABLE "DeliveryCertificate"
  ALTER COLUMN "outcome" DROP NOT NULL,
  ALTER COLUMN "occurredAt" DROP NOT NULL,
  ALTER COLUMN "signature" DROP NOT NULL,
  ADD COLUMN "note" TEXT,
  ADD COLUMN "actAt" TIMESTAMPTZ(3),
  ADD COLUMN "assessedByUserId" UUID,
  ADD COLUMN "assessedAt" TIMESTAMPTZ(3);
ALTER TABLE "DeliveryCertificate" ADD CONSTRAINT "DeliveryCertificate_assessedByUserId_fkey"
  FOREIGN KEY ("assessedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "DeliveryCertificate" ADD CONSTRAINT "DeliveryCertificate_note_check" CHECK ("note" IS NULL OR char_length("note") BETWEEN 1 AND 1000);
ALTER TABLE "DeliveryCertificate" ADD CONSTRAINT "DeliveryCertificate_assessed_check"
  CHECK (("assessedAt" IS NULL) = ("assessedByUserId" IS NULL) AND ("assessedAt" IS NULL OR ("outcome" IS NOT NULL AND "occurredAt" IS NOT NULL)));

CREATE OR REPLACE FUNCTION delivery_certificate_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    -- The rapporteur draws its effect once: its outcome, the date it runs from, who and when; nothing else changes.
    IF OLD."outcome" IS NULL AND OLD."assessedAt" IS NULL AND NEW."outcome" IS NOT NULL AND NEW."assessedAt" IS NOT NULL
       AND (to_jsonb(NEW) - 'outcome' - 'occurredAt' - 'assessedAt' - 'assessedByUserId')
         = (to_jsonb(OLD) - 'outcome' - 'occurredAt' - 'assessedAt' - 'assessedByUserId') THEN
      RETURN NEW;
    END IF;
    -- A certificate of lot 6ب written by the bailiff receives its printed document once.
    IF OLD."source" = 'BAILIFF' AND OLD."documentId" IS NULL AND NEW."documentId" IS NOT NULL
       AND (to_jsonb(NEW) - 'documentId') = (to_jsonb(OLD) - 'documentId') THEN
      RETURN NEW;
    END IF;
  END IF;
  RAISE EXCEPTION 'DeliveryCertificate_guard: certificate % is written once', OLD."id" USING ERRCODE = 'check_violation';
END;
$$;
