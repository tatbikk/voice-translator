-- Phase 3, lot «سجل الأعطال والشهادة الورقية», step 1 (docs/phases/phase-3.md; decisions 110, 111 and 137; art. 639).
-- The platform's outage register: a row is never erased; its start and who recorded it never change; its end and
-- its official bulletin are each written once, with who wrote them and when. Two outages never overlap (an ongoing
-- one runs to infinity). Enforced for every role, the running one included.
-- And the limits keep the last day before any outage extended it, the outages that extended it, and the judge's
-- confirmation of the extension (decision 111).
--
-- Expands only: a new table, nullable columns and a defaulted array on "TimeLimit". The running version writes
-- none of them; a limit without a base day has its last day for base.

CREATE TABLE "PlatformOutage" (
  "id" UUID NOT NULL,
  "startedAt" TIMESTAMPTZ(3) NOT NULL,
  "endedAt" TIMESTAMPTZ(3),
  "recordedByUserId" UUID NOT NULL,
  "recordedAt" TIMESTAMPTZ(3) NOT NULL,
  "endedByUserId" UUID,
  "endRecordedAt" TIMESTAMPTZ(3),
  "bulletinReference" TEXT,
  "bulletinByUserId" UUID,
  "bulletinRecordedAt" TIMESTAMPTZ(3),
  CONSTRAINT "PlatformOutage_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PlatformOutage_recordedByUserId_fkey" FOREIGN KEY ("recordedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "PlatformOutage_endedByUserId_fkey" FOREIGN KEY ("endedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "PlatformOutage_bulletinByUserId_fkey" FOREIGN KEY ("bulletinByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "PlatformOutage_end_after_start" CHECK ("endedAt" IS NULL OR "endedAt" > "startedAt"),
  CONSTRAINT "PlatformOutage_end_whole" CHECK (("endedAt" IS NULL) = ("endedByUserId" IS NULL) AND ("endedAt" IS NULL) = ("endRecordedAt" IS NULL)),
  CONSTRAINT "PlatformOutage_bulletin_whole" CHECK (("bulletinReference" IS NULL) = ("bulletinByUserId" IS NULL) AND ("bulletinReference" IS NULL) = ("bulletinRecordedAt" IS NULL)),
  CONSTRAINT "PlatformOutage_bulletin_after_end" CHECK ("bulletinReference" IS NULL OR "endedAt" IS NOT NULL),
  CONSTRAINT "PlatformOutage_bulletin_length" CHECK ("bulletinReference" IS NULL OR char_length("bulletinReference") BETWEEN 1 AND 120),
  CONSTRAINT "PlatformOutage_no_overlap" EXCLUDE USING gist (tstzrange("startedAt", COALESCE("endedAt", 'infinity'::timestamptz), '[)') WITH &&)
);

CREATE INDEX "PlatformOutage_startedAt_idx" ON "PlatformOutage"("startedAt");

CREATE FUNCTION platform_outage_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'PlatformOutage_guard: outage % is never erased', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."id" IS DISTINCT FROM OLD."id" OR NEW."startedAt" IS DISTINCT FROM OLD."startedAt"
     OR NEW."recordedByUserId" IS DISTINCT FROM OLD."recordedByUserId" OR NEW."recordedAt" IS DISTINCT FROM OLD."recordedAt" THEN
    RAISE EXCEPTION 'PlatformOutage_guard: the start of outage % is written once', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."endedAt" IS NOT NULL AND (NEW."endedAt" IS DISTINCT FROM OLD."endedAt"
     OR NEW."endedByUserId" IS DISTINCT FROM OLD."endedByUserId" OR NEW."endRecordedAt" IS DISTINCT FROM OLD."endRecordedAt") THEN
    RAISE EXCEPTION 'PlatformOutage_guard: the end of outage % is written once', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."bulletinReference" IS NOT NULL AND (NEW."bulletinReference" IS DISTINCT FROM OLD."bulletinReference"
     OR NEW."bulletinByUserId" IS DISTINCT FROM OLD."bulletinByUserId" OR NEW."bulletinRecordedAt" IS DISTINCT FROM OLD."bulletinRecordedAt") THEN
    RAISE EXCEPTION 'PlatformOutage_guard: the bulletin of outage % is written once', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "PlatformOutage_guard"
  BEFORE UPDATE OR DELETE ON "PlatformOutage"
  FOR EACH ROW EXECUTE FUNCTION platform_outage_guard();

CREATE FUNCTION platform_outage_no_truncate() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'PlatformOutage_guard: the register is never emptied' USING ERRCODE = 'check_violation';
END;
$$;

CREATE TRIGGER "PlatformOutage_no_truncate"
  BEFORE TRUNCATE ON "PlatformOutage"
  FOR EACH STATEMENT EXECUTE FUNCTION platform_outage_no_truncate();

ALTER TABLE "TimeLimit"
  ADD COLUMN "baseEndsAt" TIMESTAMPTZ(3),
  ADD COLUMN "baseLastDay" TEXT,
  ADD COLUMN "outageIds" UUID[] NOT NULL DEFAULT ARRAY[]::UUID[],
  ADD COLUMN "extensionConfirmedAt" TIMESTAMPTZ(3),
  ADD COLUMN "extensionConfirmedByUserId" UUID;

ALTER TABLE "TimeLimit" ADD CONSTRAINT "TimeLimit_extensionConfirmedByUserId_fkey"
  FOREIGN KEY ("extensionConfirmedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "TimeLimit" ADD CONSTRAINT "TimeLimit_confirmation_whole"
  CHECK (("extensionConfirmedAt" IS NULL) = ("extensionConfirmedByUserId" IS NULL));

CREATE INDEX "TimeLimit_status_lastDay_idx" ON "TimeLimit"("status", "lastDay");
