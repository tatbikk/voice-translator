-- Phase 4, lot 4أ (docs/phases/phase-4.md; F3-47, consolidated review of Phase 3, PH3-R-1): the service of a summons is
-- tied to the hearing it calls to. «إعادة الاستدعاء» marks superseded the summonses of the party that left and whose
-- effect is not drawn; their status stays as it is, for the bailiff may be on his way. A superseded summons has no
-- effect (server/cases/summons.ts, paper-certificate.ts, deemed.ts).
--
-- Expands only: a nullable column the running version never writes, and a guard on it.

-- AlterTable
ALTER TABLE "Envelope" ADD COLUMN "supersededAt" TIMESTAMPTZ(3);

-- The mark is written once, on a summons that left (dispatched, its effect not drawn), and never changed nor cleared.
CREATE FUNCTION envelope_superseded_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."supersededAt" IS NOT NULL AND NEW."supersededAt" IS DISTINCT FROM OLD."supersededAt" THEN
    RAISE EXCEPTION 'Envelope_superseded_guard: the mark of envelope % is written once', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."supersededAt" IS NULL AND NEW."supersededAt" IS NOT NULL AND (
       OLD."purpose" <> 'SUMMONS'
    OR OLD."dispatchedAt" IS NULL
    OR OLD."status"::text NOT IN ('DISPATCHED', 'IN_PROGRESS', 'CERTIFICATE_FILED', 'REFUSED')
    OR OLD."deemedServedAt" IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'Envelope_superseded_guard: envelope % is not a summons on its way', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "Envelope_superseded_guard"
  BEFORE UPDATE ON "Envelope"
  FOR EACH ROW EXECUTE FUNCTION envelope_superseded_guard();

-- Insertion: no envelope is born superseded.
ALTER TABLE "Envelope" ADD CONSTRAINT "Envelope_superseded_check" CHECK ("supersededAt" IS NULL OR "dispatchedAt" IS NOT NULL);
