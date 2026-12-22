-- Phase 4, lot 4هـ (docs/security/phase-4-review.md, R4E-4): the summons an expert gives to his meeting (art. 127) is tied to
-- that meeting, as a summons is to its hearing (20261216090000_summons_superseded). A later summons, or the end of the
-- measure, marks superseded the one that left and whose effect is not drawn: its status stays, it has no effect any more.
--
-- Expands only: the guard lets two more purposes be marked, and the running version never writes them.
CREATE OR REPLACE FUNCTION envelope_superseded_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."supersededAt" IS NOT NULL AND NEW."supersededAt" IS DISTINCT FROM OLD."supersededAt" THEN
    RAISE EXCEPTION 'Envelope_superseded_guard: the mark of envelope % is written once', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."supersededAt" IS NULL AND NEW."supersededAt" IS NOT NULL AND (
       OLD."purpose" NOT IN ('SUMMONS', 'EXPERT_SUMMONS', 'EXPERT_SUMMONS_COUNSEL')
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
