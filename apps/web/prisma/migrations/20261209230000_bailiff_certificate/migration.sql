-- Phase 3, lot 6ب (docs/phases/phase-3.md; arts. 84 and 85; decisions 101 and 140; F3-26). The certificate the bailiff
-- writes and signs in the platform:
--   - a certificate keeps the visa of a territorial collectivity (art. 84, third paragraph), one of the four the
--     article names;
--   - a certificate stays written once, except that the bailiff's, which the worker prints after it, receives its
--     printed document once (its other columns untouched);
--   - an envelope's designation is its bailiff's and of its file, on insertion too (review of lot 6أ, 6A-R-6).
--
-- Expands only: a nullable column and two guards replaced. The running version writes no visa, and no certificate of
-- the bailiff, nor any envelope that the new guard refuses.

ALTER TABLE "DeliveryCertificate" ADD COLUMN "localAuthorityVisa" TEXT;
ALTER TABLE "DeliveryCertificate" ADD CONSTRAINT "DeliveryCertificate_localAuthorityVisa_check"
  CHECK ("localAuthorityVisa" IS NULL OR "localAuthorityVisa" IN ('COUNCIL_PRESIDENT', 'DIRECTOR_GENERAL', 'SERVICES_DIRECTOR', 'REGISTRY_OFFICE'));

CREATE OR REPLACE FUNCTION delivery_certificate_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD."source" = 'BAILIFF' AND OLD."documentId" IS NULL AND NEW."documentId" IS NOT NULL
     AND (to_jsonb(NEW) - 'documentId') = (to_jsonb(OLD) - 'documentId') THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'DeliveryCertificate_guard: certificate % is written once', OLD."id" USING ERRCODE = 'check_violation';
END;
$$;

CREATE OR REPLACE FUNCTION envelope_agent_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  designated RECORD;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."agentUserId" IS NOT NULL AND NEW."channel"::text <> 'BAILIFF' THEN
      RAISE EXCEPTION 'Envelope_agent_guard: envelope % is not served by a bailiff', NEW."id" USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."designationId" IS NOT NULL AND NEW."agentUserId" IS NULL THEN
      RAISE EXCEPTION 'Envelope_agent_guard: envelope % names the designation of its bailiff', NEW."id" USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    -- Accepted once, started once, and only by the bailiff it is given to.
    IF OLD."acceptedAt" IS NOT NULL AND NEW."acceptedAt" IS DISTINCT FROM OLD."acceptedAt" THEN
      RAISE EXCEPTION 'Envelope_agent_guard: envelope % was accepted once', OLD."id" USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."startedAt" IS NOT NULL AND NEW."startedAt" IS DISTINCT FROM OLD."startedAt" THEN
      RAISE EXCEPTION 'Envelope_agent_guard: envelope % was started once', OLD."id" USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."agentUserId" IS DISTINCT FROM OLD."agentUserId" THEN
      -- Its bailiff is given to an envelope by the bailiff, and never changed once it is accepted.
      IF NEW."agentUserId" IS NOT NULL AND NEW."channel"::text <> 'BAILIFF' THEN
        RAISE EXCEPTION 'Envelope_agent_guard: envelope % is not served by a bailiff', OLD."id" USING ERRCODE = 'check_violation';
      END IF;
      IF OLD."acceptedAt" IS NOT NULL THEN
        RAISE EXCEPTION 'Envelope_agent_guard: envelope % keeps the bailiff who accepted it', OLD."id" USING ERRCODE = 'check_violation';
      END IF;
      IF OLD."agentUserId" IS NOT NULL AND NEW."agentUserId" IS NOT NULL THEN
        RAISE EXCEPTION 'Envelope_agent_guard: envelope % is released before it is given again', OLD."id" USING ERRCODE = 'check_violation';
      END IF;
      -- Given with the designation that gives it, released with it (the rows seeded before lot 6أ name none).
      IF (NEW."agentUserId" IS NULL) <> (NEW."designationId" IS NULL) THEN
        RAISE EXCEPTION 'Envelope_agent_guard: envelope % names the designation of its bailiff', NEW."id" USING ERRCODE = 'check_violation';
      END IF;
    ELSIF NEW."designationId" IS DISTINCT FROM OLD."designationId" THEN
      RAISE EXCEPTION 'Envelope_agent_guard: envelope % changes its designation with its bailiff', NEW."id" USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."acceptedAt" IS NOT NULL AND NEW."agentUserId" IS NULL THEN
    RAISE EXCEPTION 'Envelope_agent_guard: envelope % is accepted by its bailiff', NEW."id" USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."startedAt" IS NOT NULL AND NEW."acceptedAt" IS NULL THEN
    RAISE EXCEPTION 'Envelope_agent_guard: envelope % is started once accepted', NEW."id" USING ERRCODE = 'check_violation';
  END IF;
  -- The designation it names is its bailiff's, in its file (F3-26).
  IF NEW."designationId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."designationId" IS DISTINCT FROM OLD."designationId" OR NEW."agentUserId" IS DISTINCT FROM OLD."agentUserId") THEN
    SELECT "bailiffUserId", "caseFileId" INTO designated FROM "BailiffDesignation" WHERE "id" = NEW."designationId";
    IF NOT FOUND OR designated."bailiffUserId" IS DISTINCT FROM NEW."agentUserId" OR designated."caseFileId" IS DISTINCT FROM NEW."caseFileId" THEN
      RAISE EXCEPTION 'Envelope_agent_guard: envelope % names the designation of another bailiff or file', NEW."id" USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER "Envelope_agent_guard" ON "Envelope";
CREATE TRIGGER "Envelope_agent_guard"
  BEFORE INSERT OR UPDATE ON "Envelope"
  FOR EACH ROW EXECUTE FUNCTION envelope_agent_guard();

-- A designation also ends when its bailiff's account is disabled or his capacity withdrawn (F3-25).
ALTER TABLE "BailiffDesignation" DROP CONSTRAINT "BailiffDesignation_endedReason_check";
ALTER TABLE "BailiffDesignation" ADD CONSTRAINT "BailiffDesignation_endedReason_check"
  CHECK ("endedReason" IS NULL OR "endedReason" IN ('REPLACED', 'DECLINED', 'UNAVAILABLE'));
