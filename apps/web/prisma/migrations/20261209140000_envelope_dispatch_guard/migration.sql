-- Phase 3, شطر 5أ: «تنفيذ» (docs/phases/phase-3.md; decision 127). An envelope that left «جاهز» never comes
-- back to it, the moment of its dispatch is written once, and no envelope leaves «جاهز» for its channel
-- without that moment. Only an envelope still ready may be superseded, and the document of an envelope
-- dispatched never changes (review of شطر 5أ, F3-R-03). Enforced for every role, the running one included.
--
-- Expands only: a function and a trigger. The running version (before this شطر) never moves an envelope out
-- of READY but to SUPERSEDED (server/cases/summons.ts), and writes no "dispatchedAt"; the seeded envelopes
-- dispatched or served were created with their moment.

CREATE FUNCTION envelope_dispatch_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  -- A superseded envelope is Envelope_summons_guard's (20261209120000_summons_guard).
  IF OLD."status"::text NOT IN ('READY', 'SUPERSEDED') AND NEW."status"::text = 'READY' THEN
    RAISE EXCEPTION 'Envelope_dispatch_guard: envelope % left ready for good', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."dispatchedAt" IS NOT NULL AND NEW."dispatchedAt" IS DISTINCT FROM OLD."dispatchedAt" THEN
    RAISE EXCEPTION 'Envelope_dispatch_guard: the dispatch of envelope % is written once', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."status"::text = 'READY' AND NEW."status"::text NOT IN ('READY', 'SUPERSEDED') AND NEW."dispatchedAt" IS NULL THEN
    RAISE EXCEPTION 'Envelope_dispatch_guard: envelope % leaves ready without the moment of its dispatch', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."status"::text NOT IN ('READY', 'SUPERSEDED') AND NEW."status"::text = 'SUPERSEDED' THEN
    RAISE EXCEPTION 'Envelope_dispatch_guard: envelope % was dispatched and cannot be superseded', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."dispatchedAt" IS NOT NULL AND NEW."documentId" IS DISTINCT FROM OLD."documentId" THEN
    RAISE EXCEPTION 'Envelope_dispatch_guard: the document of envelope % is the one dispatched', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "Envelope_dispatch_guard"
  BEFORE UPDATE ON "Envelope"
  FOR EACH ROW EXECUTE FUNCTION envelope_dispatch_guard();
