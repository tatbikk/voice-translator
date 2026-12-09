-- Review of lot 4هـ (docs/security/phase-3-lot4هـ-review.md):
--   C-2: one source for the next hearing. Whenever a file has an open listing, its next hearing
--        (CaseFile.nextHearingId) is the hearing of that listing. Checked at the end of each
--        transaction (a constraint trigger, deferred), so that «تعيين الجلسة» may close one listing,
--        open the next and name the hearing in any order. A file named in a hearing with no listing,
--        as the seed and the versions before lot 4هـ left it, breaks nothing here: the release step
--        that follows this migration restores its listing (dist-server/release-repairs.mjs).
--   C-5: the outcome of a listing is set once. A move (MOVED, when, to which hearing) is never
--        undone nor rewritten, by any role (IR-46). Which columns the runtime role may change at all
--        is src/cli/db-roles.ts's.
--
-- Expands only: two functions and three triggers. The running version writes the next hearing and the
-- open listing together (server/cases/hearing.ts) and sets an outcome only from none.

CREATE FUNCTION case_next_hearing_listing_check() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  file_id UUID;
  open_hearing UUID;
  next_hearing UUID;
BEGIN
  IF TG_TABLE_NAME = 'CaseFile' THEN
    file_id := NEW."id";
  ELSE
    file_id := NEW."caseFileId";
  END IF;
  SELECT "hearingId" INTO open_hearing FROM "HearingListing" WHERE "caseFileId" = file_id AND "outcome" IS NULL;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  SELECT "nextHearingId" INTO next_hearing FROM "CaseFile" WHERE "id" = file_id;
  IF next_hearing IS DISTINCT FROM open_hearing THEN
    RAISE EXCEPTION 'CaseFile_next_hearing_listing_check: the next hearing of file % is not the hearing of its open listing', file_id
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER "CaseFile_next_hearing_listing_check"
  AFTER INSERT OR UPDATE OF "nextHearingId" ON "CaseFile"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION case_next_hearing_listing_check();

CREATE CONSTRAINT TRIGGER "HearingListing_next_hearing_listing_check"
  AFTER INSERT OR UPDATE ON "HearingListing"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION case_next_hearing_listing_check();

CREATE FUNCTION hearing_listing_outcome_once() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."outcome" IS NOT NULL AND (
       NEW."outcome" IS DISTINCT FROM OLD."outcome"
    OR NEW."outcomeAt" IS DISTINCT FROM OLD."outcomeAt"
    OR NEW."movedToHearingId" IS DISTINCT FROM OLD."movedToHearingId"
  ) THEN
    RAISE EXCEPTION 'HearingListing_outcome_once: the outcome of listing % is set once', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "HearingListing_outcome_once"
  BEFORE UPDATE ON "HearingListing"
  FOR EACH ROW EXECUTE FUNCTION hearing_listing_outcome_once();
