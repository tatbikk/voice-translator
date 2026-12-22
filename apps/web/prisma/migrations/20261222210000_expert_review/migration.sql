-- Phase 4, lot 4و, independent review (docs/security/phase-4-review.md, R4F-2, R4F-3 and R4F-6):
--   - no fees are paid for a report that does not stand: its expert removed, gone, replaced or challenged, or the report
--     returned to him and not completed, whatever the leave given before (treasury_expert_fees);
--   - an expert's summons names its meeting (Envelope.expertSessionId), so that the service of an earlier meeting tells
--     nothing of the one that stands;
--   - a limit or an envelope written without its measure is tied to it by the database: by the version that runs during the
--     release, or by the demo data (triggers TimeLimit_measure and Envelope_measure).
--
-- Expands only.
ALTER TABLE "Envelope" ADD COLUMN "expertSessionId" UUID;
ALTER TABLE "Envelope" ADD CONSTRAINT "Envelope_expertSessionId_fkey" FOREIGN KEY ("expertSessionId") REFERENCES "ExpertSession"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
UPDATE "Envelope" e SET "expertSessionId" = s.id FROM "ExpertSession" s
 WHERE e."purpose" IN ('EXPERT_SUMMONS', 'EXPERT_SUMMONS_COUNSEL') AND s."summonsDocumentId" = e."documentId";

CREATE OR REPLACE FUNCTION treasury_expert_fees() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  root uuid;
  held bigint;
  spent bigint;
BEGIN
  IF NEW."purpose" <> 'EXPERT_FEES' THEN
    RETURN NEW;
  END IF;
  IF NEW."direction" <> 'OUT' OR NEW."investigationId" IS NULL OR NEW."feeOrderId" IS NULL OR NEW."amountCents" <= 0 THEN
    RAISE EXCEPTION 'TreasuryEntry_expert_fees: fees are paid out on their order' USING ERRCODE = 'check_violation';
  END IF;
  PERFORM 1 FROM "ExpertFeeOrder" o WHERE o.id = NEW."feeOrderId" AND o."investigationId" = NEW."investigationId" AND o."caseFileId" = NEW."caseFileId" AND o."authorizedAt" IS NOT NULL AND NEW."amountCents" <= o."finalCents";
  IF NOT FOUND THEN
    RAISE EXCEPTION 'TreasuryEntry_expert_fees: the order % is not authorized for this sum', NEW."feeOrderId" USING ERRCODE = 'check_violation';
  END IF;
  PERFORM 1 FROM "Investigation" i WHERE i.id = NEW."investigationId" AND i."reportDepositedAt" IS NOT NULL
      AND i."challengeUpheldAt" IS NULL AND i."recusedAt" IS NULL AND i."replacedAt" IS NULL AND i."abandonedAt" IS NULL AND i."withdrawnAt" IS NULL
      AND NOT EXISTS (SELECT 1 FROM "ExpertChallenge" c WHERE c."investigationId" = i.id AND c."ruledAt" IS NULL)
      AND NOT EXISTS (SELECT 1 FROM "ExpertReportReturn" r WHERE r."investigationId" = i.id AND r."supplementedAt" IS NULL);
  IF NOT FOUND THEN
    RAISE EXCEPTION 'TreasuryEntry_expert_fees: the report of measure % does not stand', NEW."investigationId" USING ERRCODE = 'check_violation';
  END IF;
  SELECT COALESCE(i."rootId", i.id) INTO root FROM "Investigation" i WHERE i.id = NEW."investigationId";
  PERFORM 1 FROM "Investigation" i WHERE i.id = root FOR UPDATE;
  SELECT COALESCE(sum(p."amountCents"), 0) INTO held FROM "Payment" p JOIN "Investigation" i ON i."depositPaymentId" = p.id
   WHERE (i.id = root OR i."rootId" = root) AND p."status" = 'SUCCEEDED';
  SELECT COALESCE(sum(t."amountCents"), 0) INTO spent FROM "TreasuryEntry" t JOIN "Investigation" i ON i.id = t."investigationId"
   WHERE (i.id = root OR i."rootId" = root) AND t."direction" = 'OUT';
  IF spent + NEW."amountCents" > held THEN
    RAISE EXCEPTION 'TreasuryEntry_expert_fees: % asked, % held, % paid out', NEW."amountCents", held, spent USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION time_limit_measure() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."investigationId" IS NULL AND NEW."ruleCode" IN ('INVESTIGATION_DEPOSIT', 'EXPERT_CHALLENGE', 'EXPERT_REPORT') THEN
    SELECT i.id INTO NEW."investigationId" FROM "Investigation" i WHERE i."caseFileId" = NEW."caseFileId" AND i."createdAt" <= NEW."startsAt" ORDER BY i."createdAt" DESC LIMIT 1;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "TimeLimit_measure" BEFORE INSERT ON "TimeLimit" FOR EACH ROW EXECUTE FUNCTION time_limit_measure();

CREATE FUNCTION envelope_measure() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."purpose" IN ('EXPERT_SUMMONS', 'EXPERT_SUMMONS_COUNSEL') THEN
    NEW."expertSessionId" := (SELECT s.id FROM "ExpertSession" s WHERE s."summonsDocumentId" = NEW."documentId");
    NEW."investigationId" := COALESCE(NEW."investigationId", (SELECT s."investigationId" FROM "ExpertSession" s WHERE s.id = NEW."expertSessionId"));
  ELSIF NEW."investigationId" IS NULL AND NEW."purpose" IN ('INVESTIGATION_ORDER', 'INVESTIGATION_COUNSEL') THEN
    SELECT i.id INTO NEW."investigationId" FROM "Investigation" i WHERE i."orderDocumentId" = NEW."documentId";
  ELSIF NEW."investigationId" IS NULL AND NEW."purpose" = 'EXPERT_REPORT' THEN
    SELECT r."investigationId" INTO NEW."investigationId" FROM "ExpertReport" r WHERE r."recordDocumentId" = NEW."documentId";
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "Envelope_measure" BEFORE INSERT ON "Envelope" FOR EACH ROW EXECUTE FUNCTION envelope_measure();
