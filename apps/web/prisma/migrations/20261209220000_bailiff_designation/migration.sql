-- Phase 3, lot 6أ (docs/phases/phase-3.md; art. 87; decision 140). The bailiff designated in a file:
--   - a designation names the bailiff, who designated him (the plaintiff's lawyer or the plaintiff by the act; who
--     filed, for the bailiff designated at filing) and its source; it is never erased, and its end is written once.
--     A file has one current designation at most;
--   - an envelope names the designation that gave it its bailiff; it is accepted once, started once; its bailiff
--     is given only to an envelope by the bailiff, released only before it is accepted, and never changed once the
--     envelope is accepted;
--   - the key of a request keeps the hash of its body (F3-22).
--
-- Expands only: a new table and nullable columns. The running version writes none of them.

CREATE TABLE "BailiffDesignation" (
  "id" UUID NOT NULL,
  "caseFileId" UUID NOT NULL,
  "bailiffUserId" UUID NOT NULL,
  "designatedByUserId" UUID,
  "source" TEXT NOT NULL,
  "designatedAt" TIMESTAMPTZ(3) NOT NULL,
  "endedAt" TIMESTAMPTZ(3),
  "endedReason" TEXT,
  CONSTRAINT "BailiffDesignation_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "BailiffDesignation_source_check" CHECK ("source" IN ('FILING', 'ACT')),
  CONSTRAINT "BailiffDesignation_ended_check" CHECK (("endedAt" IS NULL) = ("endedReason" IS NULL)),
  CONSTRAINT "BailiffDesignation_endedReason_check" CHECK ("endedReason" IS NULL OR "endedReason" IN ('REPLACED', 'DECLINED'))
);
ALTER TABLE "BailiffDesignation" ADD CONSTRAINT "BailiffDesignation_caseFileId_fkey" FOREIGN KEY ("caseFileId") REFERENCES "CaseFile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "BailiffDesignation" ADD CONSTRAINT "BailiffDesignation_bailiffUserId_fkey" FOREIGN KEY ("bailiffUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "BailiffDesignation" ADD CONSTRAINT "BailiffDesignation_designatedByUserId_fkey" FOREIGN KEY ("designatedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "BailiffDesignation_caseFileId_idx" ON "BailiffDesignation"("caseFileId");
-- One current designation per file.
CREATE UNIQUE INDEX "BailiffDesignation_current_key" ON "BailiffDesignation"("caseFileId") WHERE "endedAt" IS NULL;

CREATE FUNCTION bailiff_designation_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'BailiffDesignation_guard: designation % is never erased', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."id" IS DISTINCT FROM OLD."id" OR NEW."caseFileId" IS DISTINCT FROM OLD."caseFileId" OR NEW."bailiffUserId" IS DISTINCT FROM OLD."bailiffUserId"
     OR NEW."designatedByUserId" IS DISTINCT FROM OLD."designatedByUserId" OR NEW."source" IS DISTINCT FROM OLD."source"
     OR NEW."designatedAt" IS DISTINCT FROM OLD."designatedAt" OR OLD."endedAt" IS NOT NULL THEN
    RAISE EXCEPTION 'BailiffDesignation_guard: designation % is written once, its end once', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "BailiffDesignation_guard"
  BEFORE UPDATE OR DELETE ON "BailiffDesignation"
  FOR EACH ROW EXECUTE FUNCTION bailiff_designation_guard();

ALTER TABLE "Envelope"
  ADD COLUMN "designationId" UUID,
  ADD COLUMN "acceptedAt" TIMESTAMPTZ(3),
  ADD COLUMN "startedAt" TIMESTAMPTZ(3);
ALTER TABLE "Envelope" ADD CONSTRAINT "Envelope_designationId_fkey" FOREIGN KEY ("designationId") REFERENCES "BailiffDesignation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "Envelope_designationId_idx" ON "Envelope"("designationId");

CREATE FUNCTION envelope_agent_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  -- Accepted once, started once, and only by the bailiff it is given to.
  IF OLD."acceptedAt" IS NOT NULL AND NEW."acceptedAt" IS DISTINCT FROM OLD."acceptedAt" THEN
    RAISE EXCEPTION 'Envelope_agent_guard: envelope % was accepted once', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."startedAt" IS NOT NULL AND NEW."startedAt" IS DISTINCT FROM OLD."startedAt" THEN
    RAISE EXCEPTION 'Envelope_agent_guard: envelope % was started once', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."acceptedAt" IS NOT NULL AND NEW."agentUserId" IS NULL THEN
    RAISE EXCEPTION 'Envelope_agent_guard: envelope % is accepted by its bailiff', NEW."id" USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."startedAt" IS NOT NULL AND NEW."acceptedAt" IS NULL THEN
    RAISE EXCEPTION 'Envelope_agent_guard: envelope % is started once accepted', NEW."id" USING ERRCODE = 'check_violation';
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
    -- Given with the designation that gives it, released with it (the rows seeded before this lot name none).
    IF (NEW."agentUserId" IS NULL) <> (NEW."designationId" IS NULL) THEN
      RAISE EXCEPTION 'Envelope_agent_guard: envelope % names the designation of its bailiff', NEW."id" USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NEW."designationId" IS DISTINCT FROM OLD."designationId" THEN
    RAISE EXCEPTION 'Envelope_agent_guard: envelope % changes its designation with its bailiff', NEW."id" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "Envelope_agent_guard"
  BEFORE UPDATE ON "Envelope"
  FOR EACH ROW EXECUTE FUNCTION envelope_agent_guard();

ALTER TABLE "ActRequest" ADD COLUMN "bodyHash" CHAR(64);
