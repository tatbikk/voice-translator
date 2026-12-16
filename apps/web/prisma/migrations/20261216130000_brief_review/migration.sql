-- Phase 4, review of lot 4ب (docs/security/phase-4-review.md):
--   - R4B-4: what a brief's draft ever stored is counted, removed exhibits and replaced files included, and bounded
--     (SECURITY_POLICY.briefs); the counters are reserved under the draft's lock before any byte is stored.
--   - R4B-6: the party that filed a document not yet served never changes, nor does the brief of a document, set on its
--     insertion only; the reason of the end of a representation is written with its end only.
--
-- Expands only: two columns with defaults the running version never reads, and guards replaced.

-- AlterTable
ALTER TABLE "BriefDraft" ADD COLUMN "storedBytes" BIGINT NOT NULL DEFAULT 0, ADD COLUMN "storedExhibits" INTEGER NOT NULL DEFAULT 0;

CREATE OR REPLACE FUNCTION document_brief_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW."briefId" IS DISTINCT FROM OLD."briefId" THEN
    RAISE EXCEPTION 'Document_brief_guard: the brief of document % is set on its insertion only', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."visibility"::text = 'PARTY_AND_COURT' AND NEW."depositedByPartyId" IS NULL THEN
    RAISE EXCEPTION 'Document_brief_guard: document % names no party that filed it', NEW."id" USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND (OLD."visibility"::text = 'PARTY_AND_COURT' OR OLD."briefId" IS NOT NULL)
     AND NEW."depositedByPartyId" IS DISTINCT FROM OLD."depositedByPartyId" THEN
    RAISE EXCEPTION 'Document_brief_guard: the party that filed document % never changes', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD."visibility"::text = 'PARTY_AND_COURT' AND NEW."visibility"::text NOT IN ('PARTY_AND_COURT', 'CASE') THEN
    RAISE EXCEPTION 'Document_brief_guard: document % opens to the whole file only', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD."visibility"::text <> 'PARTY_AND_COURT' AND NEW."visibility"::text = 'PARTY_AND_COURT' THEN
    RAISE EXCEPTION 'Document_brief_guard: document % never closes to its party', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION representation_end_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."endedAt" IS NOT NULL AND (NEW."endedAt" IS DISTINCT FROM OLD."endedAt" OR NEW."endReason" IS DISTINCT FROM OLD."endReason" OR NEW."endedByUserId" IS DISTINCT FROM OLD."endedByUserId") THEN
    RAISE EXCEPTION 'Representation_end_guard: representation % ended once', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."endedAt" IS NULL AND (NEW."endReason" IS NOT NULL OR NEW."endedByUserId" IS NOT NULL) THEN
    RAISE EXCEPTION 'Representation_end_guard: the end of representation % is written with its reason', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
