-- Phase 4, lot 4و: the expert challenged, replaced, his report returned, his fees fixed and paid (arts. 86, 118 to 120, 123 to
-- 128 and 195 to 197; س109, س110; findings F4-14 to F4-17).
--   - Investigation: the expert named by the parties' agreement, the measure that replaces another's expert (replacesId, and
--     rootId, the first of the chain, whose sum it keeps), his removal, his withdrawal, a longer limit asked for, the decision
--     on the raise of his fees, his statement of fees. Each written once (trigger Investigation_guard).
--   - ExpertChallenge, ExpertReportReturn, ExpertServiceExhaustion, ExpertFeeOrder, ExpertFeeObjection: each written once, and
--     its one later step once (triggers below). None is ever deleted.
--   - TimeLimit.investigationId and Envelope.investigationId: the measure a limit or an envelope belongs to, filled for the
--     rows that exist. A treasury entry of expert's fees names its measure and its order, once, and never pays out more than
--     was deposited for the measure (trigger TreasuryEntry_expert_fees).
--
-- Expands only: new tables, and columns with defaults or nullable that the running version never reads.

-- AlterTable
ALTER TABLE "TimeLimit" ADD COLUMN     "investigationId" UUID;

-- AlterTable
ALTER TABLE "Envelope" ADD COLUMN     "investigationId" UUID;

-- AlterTable
ALTER TABLE "Investigation" ADD COLUMN     "byAgreement" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "challengeUpheldAt" TIMESTAMPTZ(3),
ADD COLUMN     "extensionDays" INTEGER,
ADD COLUMN     "extensionDecidedAt" TIMESTAMPTZ(3),
ADD COLUMN     "extensionDocumentId" UUID,
ADD COLUMN     "extensionGranted" BOOLEAN,
ADD COLUMN     "extensionReason" TEXT,
ADD COLUMN     "extensionRequestedAt" TIMESTAMPTZ(3),
ADD COLUMN     "feeRaiseDecidedAt" TIMESTAMPTZ(3),
ADD COLUMN     "feeRaiseDecisionId" UUID,
ADD COLUMN     "feeRaiseGrantedCents" BIGINT,
ADD COLUMN     "feeStatementAt" TIMESTAMPTZ(3),
ADD COLUMN     "feeStatementCents" BIGINT,
ADD COLUMN     "feeStatementDocumentId" UUID,
ADD COLUMN     "feeStatementText" TEXT,
ADD COLUMN     "recusalDocumentId" UUID,
ADD COLUMN     "recusalGrounds" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "recusalReason" TEXT,
ADD COLUMN     "recusedAt" TIMESTAMPTZ(3),
ADD COLUMN     "replacedAt" TIMESTAMPTZ(3),
ADD COLUMN     "replacementGround" TEXT,
ADD COLUMN     "replacesId" UUID,
ADD COLUMN     "rootId" UUID;

-- AlterTable
ALTER TABLE "TreasuryEntry" ADD COLUMN     "feeOrderId" UUID,
ADD COLUMN     "investigationId" UUID;

-- AlterTable
ALTER TABLE "ExpertReport" ADD COLUMN     "supplementsReportId" UUID;

-- CreateTable
CREATE TABLE "ExpertChallenge" (
    "id" UUID NOT NULL,
    "investigationId" UUID NOT NULL,
    "caseFileId" UUID NOT NULL,
    "partyId" UUID NOT NULL,
    "filedByUserId" UUID NOT NULL,
    "filedAt" TIMESTAMPTZ(3) NOT NULL,
    "grounds" TEXT[],
    "statement" TEXT NOT NULL,
    "documentId" UUID NOT NULL,
    "outcome" TEXT,
    "ruledAt" TIMESTAMPTZ(3),
    "rulingDate" DATE,
    "operative" TEXT,
    "rulingDocumentId" UUID,

    CONSTRAINT "ExpertChallenge_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ExpertReportReturn" (
    "id" UUID NOT NULL,
    "investigationId" UUID NOT NULL,
    "caseFileId" UUID NOT NULL,
    "reportId" UUID NOT NULL,
    "reason" TEXT NOT NULL,
    "days" INTEGER NOT NULL,
    "documentId" UUID NOT NULL,
    "returnedAt" TIMESTAMPTZ(3) NOT NULL,
    "supplementedAt" TIMESTAMPTZ(3),
    "supplementId" UUID,

    CONSTRAINT "ExpertReportReturn_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ExpertServiceExhaustion" (
    "id" UUID NOT NULL,
    "investigationId" UUID NOT NULL,
    "partyId" UUID NOT NULL,
    "documentId" UUID NOT NULL,
    "establishedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "ExpertServiceExhaustion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ExpertFeeOrder" (
    "id" UUID NOT NULL,
    "investigationId" UUID NOT NULL,
    "caseFileId" UUID NOT NULL,
    "expertUserId" UUID NOT NULL,
    "amountCents" BIGINT NOT NULL,
    "finalCents" BIGINT NOT NULL,
    "outstandingCents" BIGINT NOT NULL,
    "reason" TEXT NOT NULL,
    "documentId" UUID NOT NULL,
    "orderedAt" TIMESTAMPTZ(3) NOT NULL,
    "authorizedAt" TIMESTAMPTZ(3),
    "authorizationDocumentId" UUID,
    "paidAt" TIMESTAMPTZ(3),
    "paidByUserId" UUID,

    CONSTRAINT "ExpertFeeOrder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ExpertFeeObjection" (
    "id" UUID NOT NULL,
    "feeOrderId" UUID NOT NULL,
    "caseFileId" UUID NOT NULL,
    "partyId" UUID,
    "filedByUserId" UUID NOT NULL,
    "filedAt" TIMESTAMPTZ(3) NOT NULL,
    "reason" TEXT NOT NULL,
    "documentId" UUID NOT NULL,
    "ruledAt" TIMESTAMPTZ(3),
    "rulingDocumentId" UUID,

    CONSTRAINT "ExpertFeeObjection_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ExpertChallenge_documentId_key" ON "ExpertChallenge"("documentId");

-- CreateIndex
CREATE UNIQUE INDEX "ExpertChallenge_rulingDocumentId_key" ON "ExpertChallenge"("rulingDocumentId");

-- CreateIndex
CREATE INDEX "ExpertChallenge_caseFileId_idx" ON "ExpertChallenge"("caseFileId");

-- CreateIndex
CREATE UNIQUE INDEX "ExpertChallenge_investigationId_partyId_key" ON "ExpertChallenge"("investigationId", "partyId");

-- CreateIndex
CREATE UNIQUE INDEX "ExpertReportReturn_documentId_key" ON "ExpertReportReturn"("documentId");

-- CreateIndex
CREATE UNIQUE INDEX "ExpertReportReturn_supplementId_key" ON "ExpertReportReturn"("supplementId");

-- CreateIndex
CREATE INDEX "ExpertReportReturn_investigationId_idx" ON "ExpertReportReturn"("investigationId");

-- CreateIndex
CREATE INDEX "ExpertReportReturn_caseFileId_idx" ON "ExpertReportReturn"("caseFileId");

-- CreateIndex
CREATE UNIQUE INDEX "ExpertServiceExhaustion_documentId_key" ON "ExpertServiceExhaustion"("documentId");

-- CreateIndex
CREATE UNIQUE INDEX "ExpertServiceExhaustion_investigationId_partyId_key" ON "ExpertServiceExhaustion"("investigationId", "partyId");

-- CreateIndex
CREATE UNIQUE INDEX "ExpertFeeOrder_investigationId_key" ON "ExpertFeeOrder"("investigationId");

-- CreateIndex
CREATE UNIQUE INDEX "ExpertFeeOrder_documentId_key" ON "ExpertFeeOrder"("documentId");

-- CreateIndex
CREATE UNIQUE INDEX "ExpertFeeOrder_authorizationDocumentId_key" ON "ExpertFeeOrder"("authorizationDocumentId");

-- CreateIndex
CREATE INDEX "ExpertFeeOrder_caseFileId_idx" ON "ExpertFeeOrder"("caseFileId");

-- CreateIndex
CREATE INDEX "ExpertFeeOrder_expertUserId_idx" ON "ExpertFeeOrder"("expertUserId");

-- CreateIndex
CREATE UNIQUE INDEX "ExpertFeeObjection_documentId_key" ON "ExpertFeeObjection"("documentId");

-- CreateIndex
CREATE INDEX "ExpertFeeObjection_feeOrderId_idx" ON "ExpertFeeObjection"("feeOrderId");

-- CreateIndex
CREATE INDEX "ExpertFeeObjection_caseFileId_idx" ON "ExpertFeeObjection"("caseFileId");

-- CreateIndex
CREATE UNIQUE INDEX "Investigation_replacesId_key" ON "Investigation"("replacesId");

-- CreateIndex
CREATE UNIQUE INDEX "Investigation_recusalDocumentId_key" ON "Investigation"("recusalDocumentId");

-- CreateIndex
CREATE UNIQUE INDEX "Investigation_extensionDocumentId_key" ON "Investigation"("extensionDocumentId");

-- CreateIndex
CREATE UNIQUE INDEX "Investigation_feeRaiseDecisionId_key" ON "Investigation"("feeRaiseDecisionId");

-- CreateIndex
CREATE UNIQUE INDEX "Investigation_feeStatementDocumentId_key" ON "Investigation"("feeStatementDocumentId");

-- CreateIndex
CREATE UNIQUE INDEX "TreasuryEntry_feeOrderId_key" ON "TreasuryEntry"("feeOrderId");

-- AddForeignKey
ALTER TABLE "TimeLimit" ADD CONSTRAINT "TimeLimit_investigationId_fkey" FOREIGN KEY ("investigationId") REFERENCES "Investigation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Envelope" ADD CONSTRAINT "Envelope_investigationId_fkey" FOREIGN KEY ("investigationId") REFERENCES "Investigation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Investigation" ADD CONSTRAINT "Investigation_replacesId_fkey" FOREIGN KEY ("replacesId") REFERENCES "Investigation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Investigation" ADD CONSTRAINT "Investigation_rootId_fkey" FOREIGN KEY ("rootId") REFERENCES "Investigation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Investigation" ADD CONSTRAINT "Investigation_recusalDocumentId_fkey" FOREIGN KEY ("recusalDocumentId") REFERENCES "Document"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Investigation" ADD CONSTRAINT "Investigation_extensionDocumentId_fkey" FOREIGN KEY ("extensionDocumentId") REFERENCES "Document"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Investigation" ADD CONSTRAINT "Investigation_feeRaiseDecisionId_fkey" FOREIGN KEY ("feeRaiseDecisionId") REFERENCES "Document"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Investigation" ADD CONSTRAINT "Investigation_feeStatementDocumentId_fkey" FOREIGN KEY ("feeStatementDocumentId") REFERENCES "Document"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TreasuryEntry" ADD CONSTRAINT "TreasuryEntry_investigationId_fkey" FOREIGN KEY ("investigationId") REFERENCES "Investigation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TreasuryEntry" ADD CONSTRAINT "TreasuryEntry_feeOrderId_fkey" FOREIGN KEY ("feeOrderId") REFERENCES "ExpertFeeOrder"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExpertReport" ADD CONSTRAINT "ExpertReport_supplementsReportId_fkey" FOREIGN KEY ("supplementsReportId") REFERENCES "ExpertReport"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExpertChallenge" ADD CONSTRAINT "ExpertChallenge_investigationId_fkey" FOREIGN KEY ("investigationId") REFERENCES "Investigation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExpertChallenge" ADD CONSTRAINT "ExpertChallenge_caseFileId_fkey" FOREIGN KEY ("caseFileId") REFERENCES "CaseFile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExpertChallenge" ADD CONSTRAINT "ExpertChallenge_partyId_fkey" FOREIGN KEY ("partyId") REFERENCES "CaseParty"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExpertChallenge" ADD CONSTRAINT "ExpertChallenge_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExpertChallenge" ADD CONSTRAINT "ExpertChallenge_rulingDocumentId_fkey" FOREIGN KEY ("rulingDocumentId") REFERENCES "Document"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExpertReportReturn" ADD CONSTRAINT "ExpertReportReturn_investigationId_fkey" FOREIGN KEY ("investigationId") REFERENCES "Investigation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExpertReportReturn" ADD CONSTRAINT "ExpertReportReturn_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExpertServiceExhaustion" ADD CONSTRAINT "ExpertServiceExhaustion_investigationId_fkey" FOREIGN KEY ("investigationId") REFERENCES "Investigation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExpertServiceExhaustion" ADD CONSTRAINT "ExpertServiceExhaustion_partyId_fkey" FOREIGN KEY ("partyId") REFERENCES "CaseParty"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExpertServiceExhaustion" ADD CONSTRAINT "ExpertServiceExhaustion_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExpertFeeOrder" ADD CONSTRAINT "ExpertFeeOrder_investigationId_fkey" FOREIGN KEY ("investigationId") REFERENCES "Investigation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExpertFeeOrder" ADD CONSTRAINT "ExpertFeeOrder_caseFileId_fkey" FOREIGN KEY ("caseFileId") REFERENCES "CaseFile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExpertFeeOrder" ADD CONSTRAINT "ExpertFeeOrder_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExpertFeeOrder" ADD CONSTRAINT "ExpertFeeOrder_authorizationDocumentId_fkey" FOREIGN KEY ("authorizationDocumentId") REFERENCES "Document"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExpertFeeObjection" ADD CONSTRAINT "ExpertFeeObjection_feeOrderId_fkey" FOREIGN KEY ("feeOrderId") REFERENCES "ExpertFeeOrder"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExpertFeeObjection" ADD CONSTRAINT "ExpertFeeObjection_partyId_fkey" FOREIGN KEY ("partyId") REFERENCES "CaseParty"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExpertFeeObjection" ADD CONSTRAINT "ExpertFeeObjection_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExpertFeeObjection" ADD CONSTRAINT "ExpertFeeObjection_rulingDocumentId_fkey" FOREIGN KEY ("rulingDocumentId") REFERENCES "Document"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- The measure of each limit and envelope that exists: the last ordered before it.
UPDATE "TimeLimit" l SET "investigationId" = (
    SELECT i.id FROM "Investigation" i WHERE i."caseFileId" = l."caseFileId" AND i."createdAt" <= l."startsAt" ORDER BY i."createdAt" DESC LIMIT 1)
 WHERE l."ruleCode" IN ('INVESTIGATION_DEPOSIT', 'EXPERT_CHALLENGE', 'EXPERT_REPORT');
UPDATE "Envelope" e SET "investigationId" = i.id FROM "Investigation" i
 WHERE e."purpose" IN ('INVESTIGATION_ORDER', 'INVESTIGATION_COUNSEL') AND i."orderDocumentId" = e."documentId";
UPDATE "Envelope" e SET "investigationId" = s."investigationId" FROM "ExpertSession" s
 WHERE e."purpose" IN ('EXPERT_SUMMONS', 'EXPERT_SUMMONS_COUNSEL') AND s."summonsDocumentId" = e."documentId";
UPDATE "Envelope" e SET "investigationId" = r."investigationId" FROM "ExpertReport" r
 WHERE e."purpose" = 'EXPERT_REPORT' AND r."recordDocumentId" = e."documentId";

-- What each act wrote comes whole.
ALTER TABLE "Investigation" ADD CONSTRAINT "Investigation_replacement_whole" CHECK (("replacedAt" IS NULL) = ("replacementGround" IS NULL));
ALTER TABLE "Investigation" ADD CONSTRAINT "Investigation_replacement_ground" CHECK ("replacementGround" IS NULL OR "replacementGround" IN ('DECLINED', 'CHALLENGED', 'LATE', 'IMPEDED'));
ALTER TABLE "Investigation" ADD CONSTRAINT "Investigation_replaces_in_chain" CHECK (("replacesId" IS NULL) = ("rootId" IS NULL) AND "rootId" IS DISTINCT FROM "id");
ALTER TABLE "Investigation" ADD CONSTRAINT "Investigation_recusal_whole" CHECK (
  ("recusedAt" IS NULL) = ("recusalReason" IS NULL) AND ("recusedAt" IS NULL) = ("recusalDocumentId" IS NULL) AND ("recusedAt" IS NULL) = (cardinality("recusalGrounds") = 0)
);
ALTER TABLE "Investigation" ADD CONSTRAINT "Investigation_extension_whole" CHECK (
  ("extensionRequestedAt" IS NULL) = ("extensionDays" IS NULL) AND ("extensionRequestedAt" IS NULL) = ("extensionDocumentId" IS NULL)
  AND ("extensionDecidedAt" IS NULL) = ("extensionGranted" IS NULL) AND ("extensionDecidedAt" IS NULL OR "extensionRequestedAt" IS NOT NULL)
);
ALTER TABLE "Investigation" ADD CONSTRAINT "Investigation_fee_raise_decision" CHECK (
  ("feeRaiseDecidedAt" IS NULL) = ("feeRaiseDecisionId" IS NULL) AND ("feeRaiseDecidedAt" IS NULL OR "feeRaiseRequestedAt" IS NOT NULL)
  AND ("feeRaiseGrantedCents" IS NULL OR ("feeRaiseDecidedAt" IS NOT NULL AND "feeRaiseGrantedCents" > 0 AND "feeRaiseGrantedCents" <= "feeRaiseCents"))
);
ALTER TABLE "Investigation" ADD CONSTRAINT "Investigation_fee_statement_whole" CHECK (
  ("feeStatementAt" IS NULL) = ("feeStatementCents" IS NULL) AND ("feeStatementAt" IS NULL) = ("feeStatementDocumentId" IS NULL) AND ("feeStatementCents" IS NULL OR "feeStatementCents" > 0)
);

-- What lot 4و adds to a measure is written once too; the guard of the lots before it stays (Investigation_guard).
CREATE FUNCTION investigation_expert_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW."byAgreement", NEW."replacesId", NEW."rootId") IS DISTINCT FROM (OLD."byAgreement", OLD."replacesId", OLD."rootId")
     OR (OLD."replacedAt" IS NOT NULL AND (NEW."replacedAt", NEW."replacementGround") IS DISTINCT FROM (OLD."replacedAt", OLD."replacementGround"))
     OR (OLD."challengeUpheldAt" IS NOT NULL AND NEW."challengeUpheldAt" IS DISTINCT FROM OLD."challengeUpheldAt")
     OR (OLD."recusedAt" IS NOT NULL AND (NEW."recusedAt", NEW."recusalGrounds", NEW."recusalReason", NEW."recusalDocumentId") IS DISTINCT FROM (OLD."recusedAt", OLD."recusalGrounds", OLD."recusalReason", OLD."recusalDocumentId"))
     OR (OLD."extensionRequestedAt" IS NOT NULL AND (NEW."extensionRequestedAt", NEW."extensionDays", NEW."extensionReason", NEW."extensionDocumentId") IS DISTINCT FROM (OLD."extensionRequestedAt", OLD."extensionDays", OLD."extensionReason", OLD."extensionDocumentId"))
     OR (OLD."extensionDecidedAt" IS NOT NULL AND (NEW."extensionDecidedAt", NEW."extensionGranted") IS DISTINCT FROM (OLD."extensionDecidedAt", OLD."extensionGranted"))
     OR (OLD."feeRaiseDecidedAt" IS NOT NULL AND (NEW."feeRaiseDecidedAt", NEW."feeRaiseGrantedCents", NEW."feeRaiseDecisionId") IS DISTINCT FROM (OLD."feeRaiseDecidedAt", OLD."feeRaiseGrantedCents", OLD."feeRaiseDecisionId"))
     OR (OLD."feeStatementAt" IS NOT NULL AND (NEW."feeStatementAt", NEW."feeStatementCents", NEW."feeStatementText", NEW."feeStatementDocumentId") IS DISTINCT FROM (OLD."feeStatementAt", OLD."feeStatementCents", OLD."feeStatementText", OLD."feeStatementDocumentId")) THEN
    RAISE EXCEPTION 'Investigation_expert_guard: what is written of the expert of investigation % never changes', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "Investigation_expert_guard" BEFORE UPDATE ON "Investigation" FOR EACH ROW EXECUTE FUNCTION investigation_expert_guard();

ALTER TABLE "ExpertChallenge" ADD CONSTRAINT "ExpertChallenge_ruling_whole" CHECK (
  ("ruledAt" IS NULL) = ("outcome" IS NULL) AND ("ruledAt" IS NULL) = ("rulingDate" IS NULL) AND ("ruledAt" IS NULL) = ("operative" IS NULL) AND ("ruledAt" IS NULL) = ("rulingDocumentId" IS NULL)
  AND ("outcome" IS NULL OR "outcome" IN ('UPHELD', 'DISMISSED'))
);
ALTER TABLE "ExpertChallenge" ADD CONSTRAINT "ExpertChallenge_grounded" CHECK (cardinality("grounds") > 0);
ALTER TABLE "ExpertReportReturn" ADD CONSTRAINT "ExpertReportReturn_completion_whole" CHECK (("supplementedAt" IS NULL) = ("supplementId" IS NULL));
CREATE UNIQUE INDEX "ExpertReportReturn_one_open_per_measure" ON "ExpertReportReturn"("investigationId") WHERE "supplementedAt" IS NULL;
ALTER TABLE "ExpertFeeOrder" ADD CONSTRAINT "ExpertFeeOrder_sums" CHECK ("amountCents" > 0 AND "finalCents" > 0 AND "outstandingCents" >= 0 AND "outstandingCents" <= "finalCents");
ALTER TABLE "ExpertFeeOrder" ADD CONSTRAINT "ExpertFeeOrder_paid_on_leave" CHECK (
  ("authorizedAt" IS NULL) = ("authorizationDocumentId" IS NULL) AND ("paidAt" IS NULL) = ("paidByUserId" IS NULL) AND ("paidAt" IS NULL OR "authorizedAt" IS NOT NULL)
);
ALTER TABLE "ExpertFeeObjection" ADD CONSTRAINT "ExpertFeeObjection_ruling_whole" CHECK (("ruledAt" IS NULL) = ("rulingDocumentId" IS NULL));
CREATE UNIQUE INDEX "ExpertFeeObjection_one_per_party" ON "ExpertFeeObjection"("feeOrderId", COALESCE("partyId", '00000000-0000-0000-0000-000000000000'::uuid));

-- Each of these rows is written once, and its one later step once; none is deleted.
CREATE FUNCTION expert_step_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  steps text[] := TG_ARGV[0]::text[];
  step text;
  changed text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION '%_guard: a row is never deleted', TG_TABLE_NAME USING ERRCODE = 'check_violation';
  END IF;
  SELECT n.key INTO changed FROM jsonb_each(to_jsonb(NEW)) n WHERE NOT (n.key = ANY(steps)) AND n.value IS DISTINCT FROM (to_jsonb(OLD) -> n.key) LIMIT 1;
  IF changed IS NOT NULL THEN
    RAISE EXCEPTION '%_guard: % never changes', TG_TABLE_NAME, changed USING ERRCODE = 'check_violation';
  END IF;
  FOREACH step IN ARRAY steps LOOP
    IF (to_jsonb(OLD) ->> step) IS NOT NULL AND (to_jsonb(NEW) -> step) IS DISTINCT FROM (to_jsonb(OLD) -> step)
       AND NOT (TG_TABLE_NAME = 'ExpertFeeOrder' AND step IN ('finalCents', 'outstandingCents') AND (to_jsonb(OLD) ->> 'authorizedAt') IS NULL) THEN
      RAISE EXCEPTION '%_guard: % is written once', TG_TABLE_NAME, step USING ERRCODE = 'check_violation';
    END IF;
  END LOOP;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "ExpertChallenge_guard" BEFORE UPDATE OR DELETE ON "ExpertChallenge" FOR EACH ROW EXECUTE FUNCTION expert_step_guard('{outcome,ruledAt,rulingDate,operative,rulingDocumentId}');
CREATE TRIGGER "ExpertReportReturn_guard" BEFORE UPDATE OR DELETE ON "ExpertReportReturn" FOR EACH ROW EXECUTE FUNCTION expert_step_guard('{supplementedAt,supplementId}');
CREATE TRIGGER "ExpertServiceExhaustion_guard" BEFORE UPDATE OR DELETE ON "ExpertServiceExhaustion" FOR EACH ROW EXECUTE FUNCTION expert_step_guard('{}');
CREATE TRIGGER "ExpertFeeOrder_guard" BEFORE UPDATE OR DELETE ON "ExpertFeeOrder" FOR EACH ROW EXECUTE FUNCTION expert_step_guard('{finalCents,outstandingCents,authorizedAt,authorizationDocumentId,paidAt,paidByUserId}');
CREATE TRIGGER "ExpertFeeObjection_guard" BEFORE UPDATE OR DELETE ON "ExpertFeeObjection" FOR EACH ROW EXECUTE FUNCTION expert_step_guard('{ruledAt,rulingDocumentId}');

-- «صرف أتعاب الخبير» (art. 120): on an order the judge authorized, no more than its sum, once, and never more than the court
-- holds for the measure and those it replaces: what was deposited for them, less what was paid out of it.
CREATE FUNCTION treasury_expert_fees() RETURNS trigger LANGUAGE plpgsql AS $$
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
CREATE TRIGGER "TreasuryEntry_expert_fees" BEFORE INSERT ON "TreasuryEntry" FOR EACH ROW EXECUTE FUNCTION treasury_expert_fees();
