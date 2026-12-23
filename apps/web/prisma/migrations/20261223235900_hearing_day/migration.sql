-- Phase 5, lot 5أ (docs/phases/phase-5.md; decision 159; arts. 88, 90, 108 to 110, 119 and 630; س69, س141):
--   - HearingComposition: who sits in a hearing, fixed by its president, version after version; HearingModeDecision: how it is
--     held. Each row is written once, and none for a hearing held or in which a decision was taken.
--   - ConclusionsMention: the briefs not served the prosecution's conclusions were declared to mention (F4-22), written once.
--   - Envelope.hearingLeft: a summons to a hearing the file left awaits no effect (F4-02), kept from CaseFile.nextHearingId.
--   - Investigation.depositDays: the days the order fixed for the deposit (IR-22), written with the order.
--
-- Expands only. The running version writes none of the new tables and columns; what it writes on a file or an envelope keeps
-- the new mark through the triggers. The mark of the envelopes already written is set once below.

CREATE TABLE "HearingComposition" (
    "id" UUID NOT NULL,
    "hearingId" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "presidentUserId" UUID NOT NULL,
    "memberUserIds" UUID[],
    "clerkUserId" UUID NOT NULL,
    "reason" TEXT,
    "fixedByRoleAssignmentId" UUID NOT NULL,
    "fixedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "HearingComposition_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "HearingComposition_version_check" CHECK ("version" > 0),
    CONSTRAINT "HearingComposition_reason_check" CHECK (("version" = 1 AND "reason" IS NULL) OR ("version" > 1 AND char_length(btrim("reason")) BETWEEN 1 AND 2000))
);
CREATE UNIQUE INDEX "HearingComposition_hearingId_version_key" ON "HearingComposition"("hearingId", "version");
ALTER TABLE "HearingComposition" ADD CONSTRAINT "HearingComposition_hearingId_fkey" FOREIGN KEY ("hearingId") REFERENCES "Hearing"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "HearingComposition" ADD CONSTRAINT "HearingComposition_presidentUserId_fkey" FOREIGN KEY ("presidentUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "HearingComposition" ADD CONSTRAINT "HearingComposition_clerkUserId_fkey" FOREIGN KEY ("clerkUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "HearingComposition" ADD CONSTRAINT "HearingComposition_fixedByRoleAssignmentId_fkey" FOREIGN KEY ("fixedByRoleAssignmentId") REFERENCES "RoleAssignment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "HearingModeDecision" (
    "id" UUID NOT NULL,
    "hearingId" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "mode" TEXT NOT NULL,
    "decidedByUserId" UUID NOT NULL,
    "decidedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "HearingModeDecision_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "HearingModeDecision_mode_check" CHECK ("mode" IN ('IN_PERSON', 'ELECTRONIC'))
);
CREATE UNIQUE INDEX "HearingModeDecision_hearingId_version_key" ON "HearingModeDecision"("hearingId", "version");
ALTER TABLE "HearingModeDecision" ADD CONSTRAINT "HearingModeDecision_hearingId_fkey" FOREIGN KEY ("hearingId") REFERENCES "Hearing"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "HearingModeDecision" ADD CONSTRAINT "HearingModeDecision_decidedByUserId_fkey" FOREIGN KEY ("decidedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Whether a hearing is still open to what its president decides of it: not held, no decision taken in it (a file moved away
-- before it is none).
CREATE FUNCTION hearing_still_open(hearing_id UUID) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM "Hearing" h WHERE h.id = hearing_id AND h."heldAt" IS NULL)
     AND NOT EXISTS (SELECT 1 FROM "HearingListing" l WHERE l."hearingId" = hearing_id AND l."outcome" IS NOT NULL AND l."outcome" <> 'MOVED');
$$;

CREATE FUNCTION hearing_composition_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  members INTEGER;
  sitting INTEGER;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'HearingComposition_guard: composition % never changes', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  IF NOT hearing_still_open(NEW."hearingId") THEN
    RAISE EXCEPTION 'HearingComposition_guard: the composition of hearing % is closed', NEW."hearingId" USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."version" <> 1 + (SELECT count(*) FROM "HearingComposition" c WHERE c."hearingId" = NEW."hearingId") THEN
    RAISE EXCEPTION 'HearingComposition_guard: version % of hearing % is out of turn', NEW."version", NEW."hearingId" USING ERRCODE = 'check_violation';
  END IF;
  -- Until its day is past, by the day of the act (the platform's clock, as the application writes it).
  IF EXISTS (SELECT 1 FROM "Hearing" h WHERE h.id = NEW."hearingId" AND (h."startsAt" AT TIME ZONE 'Africa/Casablanca')::date < (NEW."fixedAt" AT TIME ZONE 'Africa/Casablanca')::date) THEN
    RAISE EXCEPTION 'HearingComposition_guard: the day of hearing % is past', NEW."hearingId" USING ERRCODE = 'check_violation';
  END IF;
  -- «رئيس الهيئة وعضواها», or the one judge of a single-judge panel; each of them once, and the clerk none of them.
  SELECT CASE WHEN p."kind"::text = 'SINGLE' THEN 0 ELSE 2 END INTO members FROM "Hearing" h JOIN "Panel" p ON p.id = h."panelId" WHERE h.id = NEW."hearingId";
  SELECT count(*) INTO sitting FROM "User" u WHERE u.id = ANY(NEW."memberUserIds" || NEW."presidentUserId" || NEW."clerkUserId");
  IF cardinality(NEW."memberUserIds") <> members OR sitting <> members + 2 THEN
    RAISE EXCEPTION 'HearingComposition_guard: the composition of hearing % names % members, each once', NEW."hearingId", members USING ERRCODE = 'check_violation';
  END IF;
  -- Each a judge of the panel, and the clerk a hearing clerk of the court, their role and account standing (core, compositionProblem).
  IF EXISTS (
    SELECT 1 FROM unnest(NEW."memberUserIds" || NEW."presidentUserId") AS judge(id)
     WHERE NOT EXISTS (
       SELECT 1 FROM "RoleAssignment" r JOIN "User" u ON u.id = r."userId" JOIN "Hearing" h ON h.id = NEW."hearingId"
        WHERE r."userId" = judge.id AND r."courtId" = h."courtId" AND r."panelId" = h."panelId" AND r."revokedAt" IS NULL AND u."disabledAt" IS NULL
          AND r."role"::text IN ('PANEL_PRESIDENT', 'PANEL_MEMBER', 'JUDGE_RAPPORTEUR', 'JUDGE_IN_CHARGE', 'COUNSELLOR_RAPPORTEUR')))
     OR NOT EXISTS (
       SELECT 1 FROM "RoleAssignment" r JOIN "User" u ON u.id = r."userId" JOIN "Hearing" h ON h.id = NEW."hearingId"
        WHERE r."userId" = NEW."clerkUserId" AND r."courtId" = h."courtId" AND r."role"::text = 'CLERK_HEARING' AND r."revokedAt" IS NULL AND u."disabledAt" IS NULL) THEN
    RAISE EXCEPTION 'HearingComposition_guard: the composition of hearing % names someone who may not sit in it', NEW."hearingId" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "HearingComposition_guard" BEFORE INSERT OR UPDATE OR DELETE ON "HearingComposition" FOR EACH ROW EXECUTE FUNCTION hearing_composition_guard();

CREATE FUNCTION hearing_mode_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'HearingModeDecision_guard: decision % never changes', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  -- Before the hearing begins; and a judgment is always pronounced in person (art. 109; س62).
  IF NOT hearing_still_open(NEW."hearingId")
     OR NOT EXISTS (SELECT 1 FROM "Hearing" h WHERE h.id = NEW."hearingId" AND h."kind"::text = 'ORDINARY' AND h."startsAt" > NEW."decidedAt") THEN
    RAISE EXCEPTION 'HearingModeDecision_guard: how hearing % is held is decided no more', NEW."hearingId" USING ERRCODE = 'check_violation';
  END IF;
  -- The last one is the last written, whatever the platform's clock said then.
  IF NEW."version" <> 1 + (SELECT count(*) FROM "HearingModeDecision" d WHERE d."hearingId" = NEW."hearingId") THEN
    RAISE EXCEPTION 'HearingModeDecision_guard: decision % of hearing % is out of turn', NEW."version", NEW."hearingId" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "HearingModeDecision_guard" BEFORE INSERT OR UPDATE OR DELETE ON "HearingModeDecision" FOR EACH ROW EXECUTE FUNCTION hearing_mode_guard();

CREATE TABLE "ConclusionsMention" (
    "documentId" UUID NOT NULL,
    "briefId" UUID NOT NULL,

    CONSTRAINT "ConclusionsMention_pkey" PRIMARY KEY ("documentId", "briefId")
);
CREATE INDEX "ConclusionsMention_briefId_idx" ON "ConclusionsMention"("briefId");
ALTER TABLE "ConclusionsMention" ADD CONSTRAINT "ConclusionsMention_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ConclusionsMention" ADD CONSTRAINT "ConclusionsMention_briefId_fkey" FOREIGN KEY ("briefId") REFERENCES "Brief"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE FUNCTION conclusions_mention_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'ConclusionsMention_guard: what conclusions % mention never changes', OLD."documentId" USING ERRCODE = 'check_violation';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM "Document" d JOIN "Brief" b ON b."caseFileId" = d."caseFileId"
     WHERE d.id = NEW."documentId" AND d."docType" = 'PROSECUTION_CONCLUSIONS' AND b.id = NEW."briefId" AND b."servedAt" IS NULL) THEN
    RAISE EXCEPTION 'ConclusionsMention_guard: brief % is not one of the file of conclusions % that waits for its service', NEW."briefId", NEW."documentId" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "ConclusionsMention_guard" BEFORE INSERT OR UPDATE OR DELETE ON "ConclusionsMention" FOR EACH ROW EXECUTE FUNCTION conclusions_mention_guard();

-- F4-02: the mark follows the hearing of the file, moved away or moved back.
ALTER TABLE "Envelope" ADD COLUMN "hearingLeft" BOOLEAN NOT NULL DEFAULT false;
UPDATE "Envelope" e SET "hearingLeft" = true
  FROM "CaseFile" f
 WHERE f.id = e."caseFileId" AND e."purpose" = 'SUMMONS' AND e."hearingId" IS NOT NULL AND e."hearingId" IS DISTINCT FROM f."nextHearingId";

CREATE FUNCTION case_file_hearing_left() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE "Envelope" SET "hearingLeft" = ("hearingId" IS DISTINCT FROM NEW."nextHearingId")
   WHERE "caseFileId" = NEW."id" AND "purpose" = 'SUMMONS' AND "hearingId" IS NOT NULL
     AND "hearingLeft" <> ("hearingId" IS DISTINCT FROM NEW."nextHearingId");
  RETURN NULL;
END;
$$;
CREATE TRIGGER "CaseFile_hearing_left" AFTER UPDATE OF "nextHearingId" ON "CaseFile" FOR EACH ROW
  WHEN (OLD."nextHearingId" IS DISTINCT FROM NEW."nextHearingId") EXECUTE FUNCTION case_file_hearing_left();

CREATE FUNCTION envelope_hearing_left() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW."hearingLeft" := NEW."purpose" = 'SUMMONS' AND NEW."hearingId" IS NOT NULL
    AND NEW."hearingId" IS DISTINCT FROM (SELECT f."nextHearingId" FROM "CaseFile" f WHERE f.id = NEW."caseFileId");
  RETURN NEW;
END;
$$;
CREATE TRIGGER "Envelope_hearing_left" BEFORE INSERT ON "Envelope" FOR EACH ROW EXECUTE FUNCTION envelope_hearing_left();

-- IR-22: the days of the deposit, written with the order and never changed after it. The ceiling is the table's.
ALTER TABLE "Investigation" ADD COLUMN "depositDays" INTEGER;
ALTER TABLE "Investigation" ADD CONSTRAINT "Investigation_depositDays_check" CHECK ("depositDays" IS NULL OR "depositDays" > 0);
CREATE FUNCTION investigation_deposit_days_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Investigation_guard: the days of the deposit of investigation % never change', OLD."id" USING ERRCODE = 'check_violation';
END;
$$;
CREATE TRIGGER "Investigation_deposit_days_guard" BEFORE UPDATE OF "depositDays" ON "Investigation" FOR EACH ROW
  WHEN (OLD."depositDays" IS DISTINCT FROM NEW."depositDays") EXECUTE FUNCTION investigation_deposit_days_guard();
