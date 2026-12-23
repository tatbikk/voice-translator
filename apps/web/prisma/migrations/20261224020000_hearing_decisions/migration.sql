-- Phase 5, lot 5ب (docs/phases/phase-5.md; decision 163; arts. 6, 88, 90, 91, 100, 104, 106, 108 and 630; س128, س131, س142):
--   - Hearing.openedAt: «عقد الجلسة»; with heldAt, «رفع الجلسة», each written once, in their order. benchPresidentUserId and
--     benchClerkUserId: who the last version of the composition names, kept from it by the database.
--   - HearingAttendance: the presences of a file's parties in a hearing, version after version until the decision.
--   - HearingDecision: the one decision taken on each listing, or the reopening of a case reserved. Neither ever changes.
--   - CaseFile.reservationId: the decision that reserved the case; the deliberation (lot 5د) reads who sat from it.
--   - HearingListing.outcome REMOVED: the file taken off a hearing nothing was decided in (its judgment to pronounce, art. 106).
--   - Envelope.hearingLeft: only a summons to a hearing the file left before its time (F5-01; art. 88, para. 3).
--
-- Expands only: the running version writes none of the new columns and tables. It writes no outcome but MOVED.

ALTER TABLE "Hearing"
  ADD COLUMN "openedAt" TIMESTAMPTZ(3),
  ADD COLUMN "benchPresidentUserId" UUID,
  ADD COLUMN "benchClerkUserId" UUID;
CREATE INDEX "Hearing_benchPresidentUserId_idx" ON "Hearing"("benchPresidentUserId");
CREATE INDEX "Hearing_benchClerkUserId_idx" ON "Hearing"("benchClerkUserId");
UPDATE "Hearing" h SET "benchPresidentUserId" = c."presidentUserId", "benchClerkUserId" = c."clerkUserId"
  FROM "HearingComposition" c
 WHERE c."hearingId" = h.id AND c."version" = (SELECT max(l."version") FROM "HearingComposition" l WHERE l."hearingId" = h.id);

CREATE FUNCTION hearing_bench_of_composition() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE "Hearing" SET "benchPresidentUserId" = NEW."presidentUserId", "benchClerkUserId" = NEW."clerkUserId" WHERE id = NEW."hearingId";
  RETURN NULL;
END;
$$;
CREATE TRIGGER "HearingComposition_bench" AFTER INSERT ON "HearingComposition" FOR EACH ROW EXECUTE FUNCTION hearing_bench_of_composition();

-- A hearing is opened once, on its day and from its hour, with a composition; closed once, after it was opened. Once opened it
-- keeps its panel and its hour. (A hearing written as held already, before this lot or by a fixture, is not concerned.)
CREATE FUNCTION hearing_session_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."openedAt" IS DISTINCT FROM OLD."openedAt" AND (
       OLD."openedAt" IS NOT NULL OR OLD."heldAt" IS NOT NULL
    OR NEW."openedAt" < NEW."startsAt"
    OR (NEW."openedAt" AT TIME ZONE 'Africa/Casablanca')::date <> (NEW."startsAt" AT TIME ZONE 'Africa/Casablanca')::date
    OR NOT EXISTS (SELECT 1 FROM "HearingComposition" c WHERE c."hearingId" = NEW.id)
  ) THEN
    RAISE EXCEPTION 'Hearing_session_guard: hearing % may not be opened so', OLD.id USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."heldAt" IS DISTINCT FROM OLD."heldAt" AND (OLD."heldAt" IS NOT NULL OR OLD."openedAt" IS NULL OR NEW."heldAt" < OLD."openedAt") THEN
    RAISE EXCEPTION 'Hearing_session_guard: hearing % may not be closed so', OLD.id USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."openedAt" IS NOT NULL AND (NEW."startsAt", NEW."courtId", NEW."panelId", NEW."kind") IS DISTINCT FROM (OLD."startsAt", OLD."courtId", OLD."panelId", OLD."kind") THEN
    RAISE EXCEPTION 'Hearing_session_guard: hearing % was opened as it is', OLD.id USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "Hearing_session_guard" BEFORE UPDATE ON "Hearing" FOR EACH ROW EXECUTE FUNCTION hearing_session_guard();

-- The outcomes of a listing: a hearing it goes to is named by a move, an adjournment and a reservation alone.
ALTER TABLE "HearingListing" DROP CONSTRAINT "HearingListing_moved_check";
ALTER TABLE "HearingListing" ADD CONSTRAINT "HearingListing_moved_check"
  CHECK (
    ("outcome" = 'MOVED' AND "movedToHearingId" IS NOT NULL AND "outcomeAt" IS NOT NULL AND "movedToHearingId" <> "hearingId")
    OR ("outcome" IN ('ADJOURNED', 'RESERVED') AND ("movedToHearingId" IS NULL OR ("outcomeAt" IS NOT NULL AND "movedToHearingId" <> "hearingId")))
    OR (("outcome" IS NULL OR "outcome" NOT IN ('MOVED', 'ADJOURNED', 'RESERVED')) AND "movedToHearingId" IS NULL)
  );

CREATE OR REPLACE FUNCTION hearing_still_open(hearing_id UUID) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM "Hearing" h WHERE h.id = hearing_id AND h."heldAt" IS NULL)
     AND NOT EXISTS (SELECT 1 FROM "HearingListing" l WHERE l."hearingId" = hearing_id AND l."outcome" IS NOT NULL AND l."outcome" NOT IN ('MOVED', 'REMOVED'));
$$;

CREATE TABLE "HearingAttendance" (
    "id" UUID NOT NULL,
    "listingId" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "parties" JSONB NOT NULL,
    "prosecution" TEXT,
    "recordedByUserId" UUID NOT NULL,
    "recordedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "HearingAttendance_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "HearingAttendance_prosecution_check" CHECK ("prosecution" IS NULL OR "prosecution" IN ('ABSENT', 'PRESENT', 'PRESENT_CONCLUDED'))
);
CREATE UNIQUE INDEX "HearingAttendance_listingId_version_key" ON "HearingAttendance"("listingId", "version");
ALTER TABLE "HearingAttendance" ADD CONSTRAINT "HearingAttendance_listingId_fkey" FOREIGN KEY ("listingId") REFERENCES "HearingListing"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "HearingAttendance" ADD CONSTRAINT "HearingAttendance_recordedByUserId_fkey" FOREIGN KEY ("recordedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE FUNCTION hearing_attendance_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  file_id UUID;
  clerk_id UUID;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'HearingAttendance_guard: the presences % never change', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  -- While the hearing sits and the listing waits for its decision, by the clerk of its last composition.
  SELECT l."caseFileId", (SELECT c."clerkUserId" FROM "HearingComposition" c WHERE c."hearingId" = h.id ORDER BY c."version" DESC LIMIT 1) INTO file_id, clerk_id
    FROM "HearingListing" l JOIN "Hearing" h ON h.id = l."hearingId"
   WHERE l.id = NEW."listingId" AND l."outcome" IS NULL AND h."openedAt" IS NOT NULL AND h."heldAt" IS NULL;
  IF file_id IS NULL OR clerk_id IS DISTINCT FROM NEW."recordedByUserId" THEN
    RAISE EXCEPTION 'HearingAttendance_guard: no presence is marked on listing % now', NEW."listingId" USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."version" <> 1 + (SELECT count(*) FROM "HearingAttendance" a WHERE a."listingId" = NEW."listingId") THEN
    RAISE EXCEPTION 'HearingAttendance_guard: version % of listing % is out of turn', NEW."version", NEW."listingId" USING ERRCODE = 'check_violation';
  END IF;
  -- Every party of the file, once, and no other (core, attendanceProblem).
  IF jsonb_typeof(NEW."parties") <> 'array'
     OR (SELECT array_agg(e->>'partyId' ORDER BY e->>'partyId') FROM jsonb_array_elements(NEW."parties") e)
        IS DISTINCT FROM (SELECT array_agg(p.id::text ORDER BY p.id::text) FROM "CaseParty" p WHERE p."caseFileId" = file_id)
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(NEW."parties") e WHERE e->>'state' IS NULL OR e->>'state' NOT IN ('IN_PERSON', 'BY_COUNSEL', 'BY_AGENT', 'ABSENT')) THEN
    RAISE EXCEPTION 'HearingAttendance_guard: the presences of listing % are not those of its parties', NEW."listingId" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "HearingAttendance_guard" BEFORE INSERT OR UPDATE OR DELETE ON "HearingAttendance" FOR EACH ROW EXECUTE FUNCTION hearing_attendance_guard();

CREATE TABLE "HearingDecision" (
    "id" UUID NOT NULL,
    "caseFileId" UUID NOT NULL,
    "listingId" UUID,
    "reservationId" UUID,
    "kind" TEXT NOT NULL,
    "compositionId" UUID NOT NULL,
    "attendanceId" UUID,
    "reasonCode" TEXT,
    "reason" TEXT,
    "toHearingId" UUID,
    "parties" JSONB NOT NULL,
    "decidedByUserId" UUID NOT NULL,
    "decidedByRoleAssignmentId" UUID NOT NULL,
    "decidedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "HearingDecision_pkey" PRIMARY KEY ("id"),
    -- Taken in a hearing, on a listing and its presences; or the reopening of a case reserved, out of any.
    CONSTRAINT "HearingDecision_place_check" CHECK (
      ("listingId" IS NOT NULL AND "attendanceId" IS NOT NULL AND "reservationId" IS NULL)
      OR ("kind" = 'REOPENED' AND "listingId" IS NULL AND "attendanceId" IS NULL AND "reservationId" IS NOT NULL)
    ),
    CONSTRAINT "HearingDecision_kind_check" CHECK (
      ("kind" = 'ADJOURNED' AND "toHearingId" IS NOT NULL AND "reasonCode" IS NOT NULL AND "reasonCode" IN ('DEFENCE_TIME', 'ABSENT_DEFENDANT', 'CONCLUSIONS_AWAITED', 'SERVICE_AWAITED', 'SHORT_NOTICE', 'OTHER') AND ("reasonCode" <> 'OTHER' OR "reason" IS NOT NULL))
      OR ("kind" = 'RETURNED' AND "toHearingId" IS NULL AND "reasonCode" IS NULL AND "reason" IS NOT NULL)
      OR ("kind" = 'RESERVED' AND "toHearingId" IS NOT NULL AND "reasonCode" IS NULL AND "reason" IS NULL)
      OR ("kind" = 'REOPENED' AND "toHearingId" IS NULL AND "reasonCode" IS NOT NULL AND "reasonCode" IN ('NEW_FACT', 'FACT_NOT_RAISED') AND "reason" IS NOT NULL)
    ),
    CONSTRAINT "HearingDecision_reason_check" CHECK ("reason" IS NULL OR char_length(btrim("reason")) BETWEEN 1 AND 2000)
);
CREATE UNIQUE INDEX "HearingDecision_listingId_key" ON "HearingDecision"("listingId");
CREATE UNIQUE INDEX "HearingDecision_reservationId_key" ON "HearingDecision"("reservationId");
CREATE INDEX "HearingDecision_caseFileId_idx" ON "HearingDecision"("caseFileId");
CREATE INDEX "HearingDecision_toHearingId_idx" ON "HearingDecision"("toHearingId");
ALTER TABLE "HearingDecision" ADD CONSTRAINT "HearingDecision_caseFileId_fkey" FOREIGN KEY ("caseFileId") REFERENCES "CaseFile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "HearingDecision" ADD CONSTRAINT "HearingDecision_listingId_fkey" FOREIGN KEY ("listingId") REFERENCES "HearingListing"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "HearingDecision" ADD CONSTRAINT "HearingDecision_reservationId_fkey" FOREIGN KEY ("reservationId") REFERENCES "HearingDecision"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "HearingDecision" ADD CONSTRAINT "HearingDecision_compositionId_fkey" FOREIGN KEY ("compositionId") REFERENCES "HearingComposition"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "HearingDecision" ADD CONSTRAINT "HearingDecision_attendanceId_fkey" FOREIGN KEY ("attendanceId") REFERENCES "HearingAttendance"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "HearingDecision" ADD CONSTRAINT "HearingDecision_toHearingId_fkey" FOREIGN KEY ("toHearingId") REFERENCES "Hearing"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "HearingDecision" ADD CONSTRAINT "HearingDecision_decidedByUserId_fkey" FOREIGN KEY ("decidedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "HearingDecision" ADD CONSTRAINT "HearingDecision_decidedByRoleAssignmentId_fkey" FOREIGN KEY ("decidedByRoleAssignmentId") REFERENCES "RoleAssignment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE FUNCTION hearing_decision_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'HearingDecision_guard: decision % never changes', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."listingId" IS NOT NULL THEN
    -- In a hearing that sits, on a listing of the file without an outcome, by the president of its last composition, on the last
    -- presences marked.
    IF NOT EXISTS (
      SELECT 1 FROM "HearingListing" l
        JOIN "Hearing" h ON h.id = l."hearingId"
        JOIN "HearingComposition" c ON c.id = NEW."compositionId" AND c."hearingId" = h.id
        JOIN "HearingAttendance" a ON a.id = NEW."attendanceId" AND a."listingId" = l.id
       WHERE l.id = NEW."listingId" AND l."caseFileId" = NEW."caseFileId" AND l."outcome" IS NULL
         AND h."openedAt" IS NOT NULL AND h."heldAt" IS NULL AND c."presidentUserId" = NEW."decidedByUserId"
         AND c."version" = (SELECT max(x."version") FROM "HearingComposition" x WHERE x."hearingId" = h.id)
         AND a."version" = (SELECT max(y."version") FROM "HearingAttendance" y WHERE y."listingId" = l.id)) THEN
      RAISE EXCEPTION 'HearingDecision_guard: nothing may be decided on listing % so', NEW."listingId" USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."toHearingId" IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM "HearingListing" l JOIN "Hearing" h ON h.id = l."hearingId" JOIN "Hearing" n ON n.id = NEW."toHearingId"
       WHERE l.id = NEW."listingId" AND n."courtId" = h."courtId" AND n."panelId" = h."panelId" AND n."startsAt" > h."startsAt" AND n."startsAt" > NEW."decidedAt" AND n."openedAt" IS NULL AND n."heldAt" IS NULL
         AND (NEW."kind" <> 'ADJOURNED' OR n."kind"::text = 'ORDINARY')) THEN
      RAISE EXCEPTION 'HearingDecision_guard: hearing % is not one to come of the same panel', NEW."toHearingId" USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NOT EXISTS (
    -- The reopening of the case by the president of the composition that reserved it, while it stays reserved.
    SELECT 1 FROM "HearingDecision" r JOIN "HearingComposition" c ON c.id = r."compositionId" JOIN "CaseFile" f ON f.id = r."caseFileId"
     WHERE r.id = NEW."reservationId" AND r."kind" = 'RESERVED' AND r."caseFileId" = NEW."caseFileId" AND r."compositionId" = NEW."compositionId"
       AND f."reservationId" = r.id AND c."presidentUserId" = NEW."decidedByUserId") THEN
    RAISE EXCEPTION 'HearingDecision_guard: reservation % may not be undone so', NEW."reservationId" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "HearingDecision_guard" BEFORE INSERT OR UPDATE OR DELETE ON "HearingDecision" FOR EACH ROW EXECUTE FUNCTION hearing_decision_guard();

ALTER TABLE "CaseFile" ADD COLUMN "reservationId" UUID;
CREATE UNIQUE INDEX "CaseFile_reservationId_key" ON "CaseFile"("reservationId");
ALTER TABLE "CaseFile" ADD CONSTRAINT "CaseFile_reservationId_fkey" FOREIGN KEY ("reservationId") REFERENCES "HearingDecision"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE FUNCTION case_file_reservation_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "HearingDecision" d WHERE d.id = NEW."reservationId" AND d."caseFileId" = NEW.id AND d."kind" = 'RESERVED') THEN
    RAISE EXCEPTION 'CaseFile_reservation_guard: decision % reserved another file, or nothing', NEW."reservationId" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "CaseFile_reservation_guard" BEFORE INSERT OR UPDATE OF "reservationId" ON "CaseFile" FOR EACH ROW WHEN (NEW."reservationId" IS NOT NULL) EXECUTE FUNCTION case_file_reservation_guard();

-- A judgment is pronounced in person (art. 109; س62): the hearing a case was reserved for is not turned electronic.
CREATE FUNCTION hearing_mode_pronouncement_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."mode" <> 'IN_PERSON' AND EXISTS (SELECT 1 FROM "HearingListing" l JOIN "CaseFile" f ON f.id = l."caseFileId" WHERE l."hearingId" = NEW."hearingId" AND l."outcome" IS NULL AND f."reservationId" IS NOT NULL) THEN
    RAISE EXCEPTION 'HearingModeDecision_guard: a judgment is to be pronounced in hearing %', NEW."hearingId" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "HearingModeDecision_pronouncement_guard" BEFORE INSERT ON "HearingModeDecision" FOR EACH ROW EXECUTE FUNCTION hearing_mode_pronouncement_guard();

-- F5-01: a summons is left behind when its hearing is not the file's any more, unless the file left it once its hour had come: a
-- service done before that hour is lawful then (art. 88, para. 3), and its certificate awaits its effect.
CREATE FUNCTION summons_hearing_left(file_id UUID, summons_hearing UUID, file_hearing UUID) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT summons_hearing IS DISTINCT FROM file_hearing
     AND NOT EXISTS (SELECT 1 FROM "HearingListing" l JOIN "Hearing" h ON h.id = l."hearingId" WHERE l."caseFileId" = file_id AND l."hearingId" = summons_hearing AND l."outcomeAt" >= h."startsAt");
$$;
CREATE OR REPLACE FUNCTION case_file_hearing_left() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE "Envelope" SET "hearingLeft" = summons_hearing_left(NEW."id", "hearingId", NEW."nextHearingId")
   WHERE "caseFileId" = NEW."id" AND "purpose" = 'SUMMONS' AND "hearingId" IS NOT NULL
     AND "hearingLeft" <> summons_hearing_left(NEW."id", "hearingId", NEW."nextHearingId");
  RETURN NULL;
END;
$$;
CREATE OR REPLACE FUNCTION envelope_hearing_left() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW."hearingLeft" := NEW."purpose" = 'SUMMONS' AND NEW."hearingId" IS NOT NULL
    AND summons_hearing_left(NEW."caseFileId", NEW."hearingId", (SELECT f."nextHearingId" FROM "CaseFile" f WHERE f.id = NEW."caseFileId"));
  RETURN NEW;
END;
$$;
UPDATE "Envelope" e SET "hearingLeft" = false
 WHERE e."hearingLeft" AND NOT summons_hearing_left(e."caseFileId", e."hearingId", (SELECT f."nextHearingId" FROM "CaseFile" f WHERE f.id = e."caseFileId"));
