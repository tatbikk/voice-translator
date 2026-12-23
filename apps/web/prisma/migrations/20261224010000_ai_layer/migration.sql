-- Phase 8, lot 8أ (docs/phases/phase-8.md; decision 302; art. 624; conception, lines 27, 35 and 425): the AI layer's own tables.
-- Expands only: five new tables, no change to any other. The running version reads and writes none of them.
--   - a provider's key keeps its row for good, its provider and author never change; its deletion is dated once and final;
--   - the model of a function at a rank, and the activation of a function in a court, are never rewritten: each ends once;
--   - the technical log is written once, by any role.

CREATE TABLE "AiProviderKey" (
  "id" UUID NOT NULL,
  "provider" TEXT NOT NULL,
  "label" TEXT NOT NULL,
  "dailyCap" INTEGER NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL,
  "createdByUserId" UUID NOT NULL,
  "disabledAt" TIMESTAMPTZ(3),
  "deletedAt" TIMESTAMPTZ(3),
  "lastTestAt" TIMESTAMPTZ(3),
  "lastTestResult" TEXT,
  CONSTRAINT "AiProviderKey_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "AiProviderKey_provider" CHECK ("provider" IN ('DEEPSEEK', 'OPENAI', 'CLAUDE', 'GEMINI', 'HOSTED')),
  CONSTRAINT "AiProviderKey_label" CHECK (char_length("label") BETWEEN 1 AND 60),
  CONSTRAINT "AiProviderKey_dailyCap" CHECK ("dailyCap" BETWEEN 1 AND 100000)
);

CREATE TABLE "AiAssignment" (
  "id" UUID NOT NULL,
  "functionCode" TEXT NOT NULL,
  "rank" INTEGER NOT NULL,
  "keyId" UUID NOT NULL,
  "model" TEXT NOT NULL,
  "setAt" TIMESTAMPTZ(3) NOT NULL,
  "setByUserId" UUID NOT NULL,
  "replacedAt" TIMESTAMPTZ(3),
  "replacedByUserId" UUID,
  CONSTRAINT "AiAssignment_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "AiAssignment_keyId_fkey" FOREIGN KEY ("keyId") REFERENCES "AiProviderKey"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "AiAssignment_rank" CHECK ("rank" BETWEEN 0 AND 3),
  CONSTRAINT "AiAssignment_model" CHECK (char_length("model") BETWEEN 1 AND 100),
  CONSTRAINT "AiAssignment_end_whole" CHECK (("replacedAt" IS NULL) = ("replacedByUserId" IS NULL))
);
CREATE INDEX "AiAssignment_functionCode_replacedAt_idx" ON "AiAssignment"("functionCode", "replacedAt");
CREATE UNIQUE INDEX "AiAssignment_current_rank" ON "AiAssignment"("functionCode", "rank") WHERE "replacedAt" IS NULL;

CREATE TABLE "AiActivation" (
  "id" UUID NOT NULL,
  "functionCode" TEXT NOT NULL,
  "courtId" UUID NOT NULL,
  "enabledAt" TIMESTAMPTZ(3) NOT NULL,
  "enabledByUserId" UUID NOT NULL,
  "disabledAt" TIMESTAMPTZ(3),
  "disabledByUserId" UUID,
  CONSTRAINT "AiActivation_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "AiActivation_courtId_fkey" FOREIGN KEY ("courtId") REFERENCES "Court"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "AiActivation_end_whole" CHECK (("disabledAt" IS NULL) = ("disabledByUserId" IS NULL))
);
CREATE INDEX "AiActivation_functionCode_courtId_idx" ON "AiActivation"("functionCode", "courtId");
CREATE UNIQUE INDEX "AiActivation_running" ON "AiActivation"("functionCode", "courtId") WHERE "disabledAt" IS NULL;

CREATE TABLE "AiUsage" (
  "id" UUID NOT NULL,
  "at" TIMESTAMPTZ(3) NOT NULL,
  "purpose" TEXT NOT NULL,
  "functionCode" TEXT,
  "userId" UUID NOT NULL,
  "courtId" UUID,
  "caseFileId" UUID,
  "keyId" UUID NOT NULL,
  "provider" TEXT NOT NULL,
  "model" TEXT,
  "instructionsVersion" TEXT,
  "result" TEXT NOT NULL,
  "durationMs" INTEGER NOT NULL,
  "inputTokens" INTEGER,
  "outputTokens" INTEGER,
  CONSTRAINT "AiUsage_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "AiUsage_purpose" CHECK ("purpose" IN ('FUNCTION', 'TRIAL', 'CONNECTION_TEST')),
  CONSTRAINT "AiUsage_result" CHECK ("result" ~ '^[A-Z_]{2,40}$')
);
CREATE INDEX "AiUsage_at_idx" ON "AiUsage"("at");
CREATE INDEX "AiUsage_keyId_at_idx" ON "AiUsage"("keyId", "at");

CREATE TABLE "AiLayerSetting" (
  "id" INTEGER NOT NULL DEFAULT 1,
  "userDailyCap" INTEGER NOT NULL DEFAULT 40,
  "updatedAt" TIMESTAMPTZ(3),
  "updatedByUserId" UUID,
  CONSTRAINT "AiLayerSetting_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "AiLayerSetting_one" CHECK ("id" = 1),
  CONSTRAINT "AiLayerSetting_userDailyCap" CHECK ("userDailyCap" BETWEEN 1 AND 100000)
);
INSERT INTO "AiLayerSetting" ("id") VALUES (1);

CREATE FUNCTION ai_record_kept() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '%_guard: a row of this table is never erased', TG_TABLE_NAME USING ERRCODE = 'check_violation';
END;
$$;

CREATE FUNCTION ai_provider_key_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW."id", NEW."provider", NEW."label", NEW."createdAt", NEW."createdByUserId") IS DISTINCT FROM (OLD."id", OLD."provider", OLD."label", OLD."createdAt", OLD."createdByUserId") THEN
    RAISE EXCEPTION 'AiProviderKey_guard: the provider, the name and the author of key % are written once', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."deletedAt" IS NOT NULL THEN
    RAISE EXCEPTION 'AiProviderKey_guard: key % was deleted', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION ai_assignment_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."replacedAt" IS NOT NULL OR (NEW."id", NEW."functionCode", NEW."rank", NEW."keyId", NEW."model", NEW."setAt", NEW."setByUserId")
     IS DISTINCT FROM (OLD."id", OLD."functionCode", OLD."rank", OLD."keyId", OLD."model", OLD."setAt", OLD."setByUserId") THEN
    RAISE EXCEPTION 'AiAssignment_guard: assignment % changes only by its end, once', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION ai_activation_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."disabledAt" IS NOT NULL OR (NEW."id", NEW."functionCode", NEW."courtId", NEW."enabledAt", NEW."enabledByUserId")
     IS DISTINCT FROM (OLD."id", OLD."functionCode", OLD."courtId", OLD."enabledAt", OLD."enabledByUserId") THEN
    RAISE EXCEPTION 'AiActivation_guard: activation % changes only by its end, once', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "AiProviderKey_guard" BEFORE UPDATE ON "AiProviderKey" FOR EACH ROW EXECUTE FUNCTION ai_provider_key_guard();
CREATE TRIGGER "AiAssignment_guard" BEFORE UPDATE ON "AiAssignment" FOR EACH ROW EXECUTE FUNCTION ai_assignment_guard();
CREATE TRIGGER "AiActivation_guard" BEFORE UPDATE ON "AiActivation" FOR EACH ROW EXECUTE FUNCTION ai_activation_guard();
CREATE TRIGGER "AiUsage_guard" BEFORE UPDATE ON "AiUsage" FOR EACH ROW EXECUTE FUNCTION ai_record_kept();
CREATE TRIGGER "AiProviderKey_kept" BEFORE DELETE OR TRUNCATE ON "AiProviderKey" FOR EACH STATEMENT EXECUTE FUNCTION ai_record_kept();
CREATE TRIGGER "AiAssignment_kept" BEFORE DELETE OR TRUNCATE ON "AiAssignment" FOR EACH STATEMENT EXECUTE FUNCTION ai_record_kept();
CREATE TRIGGER "AiActivation_kept" BEFORE DELETE OR TRUNCATE ON "AiActivation" FOR EACH STATEMENT EXECUTE FUNCTION ai_record_kept();
CREATE TRIGGER "AiUsage_kept" BEFORE DELETE OR TRUNCATE ON "AiUsage" FOR EACH STATEMENT EXECUTE FUNCTION ai_record_kept();
