-- Phase 8, lot 8ب (docs/phases/phase-8.md; decision 303; conception, lines 27, 35 and 45; F8-03): the proposals of the AI layer, the
-- measurements of its functions, and the technical log written before a request leaves and after its answer.
-- Expands only: three new tables, two nullable columns and one more purpose on "AiUsage". The running version writes its rows of
-- that table as before.
--   - a proposal is written once, encrypted for its asker, and closed once; it is never erased (س310);
--   - a report and its items are written once; an item is assessed once, a report completed once; none is erased.

ALTER TABLE "AiUsage" ADD COLUMN "requestId" UUID;
-- The real time of the row, whatever the platform clock of the demo says: the database's own. The rows before this lot have none.
ALTER TABLE "AiUsage" ADD COLUMN "recordedAt" TIMESTAMPTZ(3);
ALTER TABLE "AiUsage" ALTER COLUMN "recordedAt" SET DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "AiUsage" DROP CONSTRAINT "AiUsage_purpose";
ALTER TABLE "AiUsage" ADD CONSTRAINT "AiUsage_purpose" CHECK ("purpose" IN ('FUNCTION', 'TRIAL', 'CONNECTION_TEST', 'MEASUREMENT'));
CREATE INDEX "AiUsage_requestId_idx" ON "AiUsage"("requestId");

CREATE TABLE "AiProposal" (
  "id" UUID NOT NULL,
  "functionCode" TEXT NOT NULL,
  "caseFileId" UUID NOT NULL,
  "courtId" UUID NOT NULL,
  "userId" UUID NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL,
  "provider" TEXT NOT NULL,
  "model" TEXT NOT NULL,
  "instructionsVersion" TEXT NOT NULL,
  "sources" JSONB NOT NULL,
  "sourcesHash" CHAR(64) NOT NULL,
  "ciphertext" BYTEA NOT NULL,
  "iv" BYTEA NOT NULL,
  "tag" BYTEA NOT NULL,
  "keyVersion" INTEGER NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'PENDING',
  "closedAt" TIMESTAMPTZ(3),
  "editedCiphertext" BYTEA,
  "editedIv" BYTEA,
  "editedTag" BYTEA,
  CONSTRAINT "AiProposal_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "AiProposal_caseFileId_fkey" FOREIGN KEY ("caseFileId") REFERENCES "CaseFile"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "AiProposal_status" CHECK ("status" IN ('PENDING', 'ACCEPTED', 'EDITED', 'REJECTED')),
  CONSTRAINT "AiProposal_closed_whole" CHECK (("status" = 'PENDING') = ("closedAt" IS NULL)),
  CONSTRAINT "AiProposal_edited_whole" CHECK (
    ("status" = 'EDITED') = ("editedCiphertext" IS NOT NULL) AND ("status" = 'EDITED') = ("editedIv" IS NOT NULL) AND ("status" = 'EDITED') = ("editedTag" IS NOT NULL)
  )
);
CREATE INDEX "AiProposal_caseFileId_userId_functionCode_createdAt_idx" ON "AiProposal"("caseFileId", "userId", "functionCode", "createdAt");
CREATE INDEX "AiProposal_functionCode_courtId_idx" ON "AiProposal"("functionCode", "courtId");

CREATE TABLE "AiMeasurement" (
  "id" UUID NOT NULL,
  "functionCode" TEXT NOT NULL,
  "keyId" UUID NOT NULL,
  "provider" TEXT NOT NULL,
  "model" TEXT NOT NULL,
  "instructionsVersion" TEXT NOT NULL,
  "setVersion" TEXT NOT NULL,
  "startedAt" TIMESTAMPTZ(3) NOT NULL,
  "startedByUserId" UUID NOT NULL,
  "completedAt" TIMESTAMPTZ(3),
  CONSTRAINT "AiMeasurement_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "AiMeasurement_keyId_fkey" FOREIGN KEY ("keyId") REFERENCES "AiProviderKey"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "AiMeasurement_functionCode_completedAt_idx" ON "AiMeasurement"("functionCode", "completedAt");

CREATE TABLE "AiMeasurementItem" (
  "id" UUID NOT NULL,
  "measurementId" UUID NOT NULL,
  "itemCode" TEXT NOT NULL,
  "ranAt" TIMESTAMPTZ(3) NOT NULL,
  "result" TEXT NOT NULL,
  "durationMs" INTEGER NOT NULL,
  "expected" INTEGER NOT NULL,
  "found" INTEGER NOT NULL,
  "trapped" INTEGER NOT NULL,
  "output" JSONB,
  "verdict" TEXT,
  "verdictAt" TIMESTAMPTZ(3),
  "verdictByUserId" UUID,
  CONSTRAINT "AiMeasurementItem_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "AiMeasurementItem_measurementId_fkey" FOREIGN KEY ("measurementId") REFERENCES "AiMeasurement"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "AiMeasurementItem_result" CHECK ("result" ~ '^[A-Z_]{2,40}$'),
  CONSTRAINT "AiMeasurementItem_output" CHECK (("result" = 'OK') = ("output" IS NOT NULL)),
  CONSTRAINT "AiMeasurementItem_verdict" CHECK ("verdict" IS NULL OR ("verdict" IN ('ACCEPTED', 'EDITED', 'REJECTED') AND "result" = 'OK')),
  CONSTRAINT "AiMeasurementItem_verdict_whole" CHECK (("verdict" IS NULL) = ("verdictAt" IS NULL) AND ("verdict" IS NULL) = ("verdictByUserId" IS NULL))
);
CREATE UNIQUE INDEX "AiMeasurementItem_measurementId_itemCode_key" ON "AiMeasurementItem"("measurementId", "itemCode");

CREATE FUNCTION ai_proposal_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."status" <> 'PENDING' OR NEW."status" = 'PENDING' OR
     (to_jsonb(NEW) - '{status,closedAt,editedCiphertext,editedIv,editedTag}'::text[]) IS DISTINCT FROM (to_jsonb(OLD) - '{status,closedAt,editedCiphertext,editedIv,editedTag}'::text[]) THEN
    RAISE EXCEPTION 'AiProposal_guard: proposal % changes only by its end, once', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION ai_measurement_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."completedAt" IS NOT NULL OR (to_jsonb(NEW) - 'completedAt') IS DISTINCT FROM (to_jsonb(OLD) - 'completedAt') THEN
    RAISE EXCEPTION 'AiMeasurement_guard: report % changes only by its completion, once', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION ai_measurement_item_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."verdict" IS NOT NULL THEN
      RAISE EXCEPTION 'AiMeasurementItem_guard: an item is assessed after it ran' USING ERRCODE = 'check_violation';
    END IF;
  ELSIF OLD."verdict" IS NOT NULL OR
     (to_jsonb(NEW) - '{verdict,verdictAt,verdictByUserId}'::text[]) IS DISTINCT FROM (to_jsonb(OLD) - '{verdict,verdictAt,verdictByUserId}'::text[]) THEN
    RAISE EXCEPTION 'AiMeasurementItem_guard: item % changes only by its assessment, once', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM "AiMeasurement" m WHERE m."id" = NEW."measurementId" AND m."completedAt" IS NOT NULL) THEN
    RAISE EXCEPTION 'AiMeasurementItem_guard: report % is complete', NEW."measurementId" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "AiProposal_guard" BEFORE UPDATE ON "AiProposal" FOR EACH ROW EXECUTE FUNCTION ai_proposal_guard();
CREATE TRIGGER "AiMeasurement_guard" BEFORE UPDATE ON "AiMeasurement" FOR EACH ROW EXECUTE FUNCTION ai_measurement_guard();
CREATE TRIGGER "AiMeasurementItem_guard" BEFORE INSERT OR UPDATE ON "AiMeasurementItem" FOR EACH ROW EXECUTE FUNCTION ai_measurement_item_guard();
CREATE TRIGGER "AiProposal_kept" BEFORE DELETE OR TRUNCATE ON "AiProposal" FOR EACH STATEMENT EXECUTE FUNCTION ai_record_kept();
CREATE TRIGGER "AiMeasurement_kept" BEFORE DELETE OR TRUNCATE ON "AiMeasurement" FOR EACH STATEMENT EXECUTE FUNCTION ai_record_kept();
CREATE TRIGGER "AiMeasurementItem_kept" BEFORE DELETE OR TRUNCATE ON "AiMeasurementItem" FOR EACH STATEMENT EXECUTE FUNCTION ai_record_kept();
