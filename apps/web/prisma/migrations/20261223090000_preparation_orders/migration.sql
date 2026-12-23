-- Phase 4, lot 4ح (docs/phases/phase-4.md; arts. 105, 122, 619 and 631):
--   - ProductionRequest: a party's written request that another produce a document (art. 122), decided once.
--   - PreparationOrder: an order to produce a document, to bring an original (art. 631) or to complete a court fee (art. 619).
--     What was ordered never changes; its service on another than the parties, its answer and what met it are each written
--     once (triggers ProductionRequest_guard and PreparationOrder_guard); what it names is of the very file.
--   - TimeLimit.preparationOrderId and Envelope.preparationOrderId: the order a limit or an envelope belongs to; null for others.
--
-- One fee warning of a party waits at a time: another takes its place (index PreparationOrder_fee_pending).
--
-- Expands only: new tables, new nullable columns.

-- CreateEnum
CREATE TYPE "PreparationOrderKind" AS ENUM ('DOCUMENT', 'ORIGINAL', 'FEE');

-- AlterTable
ALTER TABLE "TimeLimit" ADD COLUMN     "preparationOrderId" UUID;

-- AlterTable
ALTER TABLE "Envelope" ADD COLUMN     "preparationOrderId" UUID;

-- CreateTable
CREATE TABLE "ProductionRequest" (
    "id" UUID NOT NULL,
    "caseFileId" UUID NOT NULL,
    "partyId" UUID NOT NULL,
    "requestedByUserId" UUID NOT NULL,
    "requestedAt" TIMESTAMPTZ(3) NOT NULL,
    "holderPartyId" UUID,
    "thirdPartyName" TEXT,
    "thirdPartyAddress" TEXT,
    "documentKind" TEXT NOT NULL,
    "reason" TEXT,
    "decidedAt" TIMESTAMPTZ(3),
    "granted" BOOLEAN,
    "refusalReason" TEXT,
    "refusalDocumentId" UUID,

    CONSTRAINT "ProductionRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PreparationOrder" (
    "id" UUID NOT NULL,
    "caseFileId" UUID NOT NULL,
    "kind" "PreparationOrderKind" NOT NULL,
    "documentId" UUID NOT NULL,
    "orderedByUserId" UUID NOT NULL,
    "orderedAt" TIMESTAMPTZ(3) NOT NULL,
    "days" INTEGER NOT NULL,
    "partyId" UUID,
    "thirdPartyName" TEXT,
    "thirdPartyAddress" TEXT,
    "requestId" UUID,
    "briefId" UUID,
    "requesterPartyId" UUID,
    "documentKind" TEXT,
    "documentIds" UUID[],
    "amountCents" BIGINT,
    "reason" TEXT,
    "thirdPartyServedOn" DATE,
    "answeredAt" TIMESTAMPTZ(3),
    "answeredByUserId" UUID,
    "answerMode" TEXT,
    "answerOn" DATE,
    "answerText" TEXT,
    "completedAt" TIMESTAMPTZ(3),
    "completedByUserId" UUID,
    "completedOn" DATE,
    "resultDocumentId" UUID,
    "originalLocation" TEXT,
    "paymentId" UUID,
    "supersededAt" TIMESTAMPTZ(3),

    CONSTRAINT "PreparationOrder_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ProductionRequest_refusalDocumentId_key" ON "ProductionRequest"("refusalDocumentId");

-- CreateIndex
CREATE INDEX "ProductionRequest_caseFileId_idx" ON "ProductionRequest"("caseFileId");

-- CreateIndex
CREATE UNIQUE INDEX "PreparationOrder_documentId_key" ON "PreparationOrder"("documentId");

-- CreateIndex
CREATE UNIQUE INDEX "PreparationOrder_requestId_key" ON "PreparationOrder"("requestId");

-- CreateIndex
CREATE UNIQUE INDEX "PreparationOrder_resultDocumentId_key" ON "PreparationOrder"("resultDocumentId");

-- CreateIndex
CREATE UNIQUE INDEX "PreparationOrder_paymentId_key" ON "PreparationOrder"("paymentId");

-- CreateIndex
CREATE INDEX "PreparationOrder_caseFileId_idx" ON "PreparationOrder"("caseFileId");

-- CreateIndex
CREATE INDEX "PreparationOrder_briefId_idx" ON "PreparationOrder"("briefId");

-- CreateIndex
CREATE INDEX "TimeLimit_preparationOrderId_idx" ON "TimeLimit"("preparationOrderId");

-- CreateIndex
CREATE INDEX "Envelope_preparationOrderId_idx" ON "Envelope"("preparationOrderId");

-- AddForeignKey
ALTER TABLE "Envelope" ADD CONSTRAINT "Envelope_preparationOrderId_fkey" FOREIGN KEY ("preparationOrderId") REFERENCES "PreparationOrder"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TimeLimit" ADD CONSTRAINT "TimeLimit_preparationOrderId_fkey" FOREIGN KEY ("preparationOrderId") REFERENCES "PreparationOrder"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductionRequest" ADD CONSTRAINT "ProductionRequest_caseFileId_fkey" FOREIGN KEY ("caseFileId") REFERENCES "CaseFile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductionRequest" ADD CONSTRAINT "ProductionRequest_partyId_caseFileId_fkey" FOREIGN KEY ("partyId", "caseFileId") REFERENCES "CaseParty"("id", "caseFileId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductionRequest" ADD CONSTRAINT "ProductionRequest_holderPartyId_caseFileId_fkey" FOREIGN KEY ("holderPartyId", "caseFileId") REFERENCES "CaseParty"("id", "caseFileId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductionRequest" ADD CONSTRAINT "ProductionRequest_refusalDocumentId_fkey" FOREIGN KEY ("refusalDocumentId") REFERENCES "Document"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PreparationOrder" ADD CONSTRAINT "PreparationOrder_caseFileId_fkey" FOREIGN KEY ("caseFileId") REFERENCES "CaseFile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PreparationOrder" ADD CONSTRAINT "PreparationOrder_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PreparationOrder" ADD CONSTRAINT "PreparationOrder_partyId_caseFileId_fkey" FOREIGN KEY ("partyId", "caseFileId") REFERENCES "CaseParty"("id", "caseFileId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PreparationOrder" ADD CONSTRAINT "PreparationOrder_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "ProductionRequest"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PreparationOrder" ADD CONSTRAINT "PreparationOrder_briefId_fkey" FOREIGN KEY ("briefId") REFERENCES "Brief"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PreparationOrder" ADD CONSTRAINT "PreparationOrder_requesterPartyId_caseFileId_fkey" FOREIGN KEY ("requesterPartyId", "caseFileId") REFERENCES "CaseParty"("id", "caseFileId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PreparationOrder" ADD CONSTRAINT "PreparationOrder_resultDocumentId_fkey" FOREIGN KEY ("resultDocumentId") REFERENCES "Document"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PreparationOrder" ADD CONSTRAINT "PreparationOrder_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "Payment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


ALTER TABLE "ProductionRequest"
  ADD CONSTRAINT "ProductionRequest_holder_check" CHECK (
    ("holderPartyId" IS NULL) = ("thirdPartyName" IS NOT NULL)
    AND ("thirdPartyName" IS NULL) = ("thirdPartyAddress" IS NULL)
    AND "holderPartyId" IS DISTINCT FROM "partyId"
  ),
  ADD CONSTRAINT "ProductionRequest_decision_check" CHECK (
    ("decidedAt" IS NULL) = ("granted" IS NULL)
    AND (COALESCE("granted", true) = ("refusalReason" IS NULL))
    AND ("refusalReason" IS NULL) = ("refusalDocumentId" IS NULL)
  );

ALTER TABLE "PreparationOrder"
  ADD CONSTRAINT "PreparationOrder_days_check" CHECK ("days" BETWEEN 1 AND 90),
  ADD CONSTRAINT "PreparationOrder_addressee_check" CHECK (
    ("partyId" IS NULL) = ("thirdPartyName" IS NOT NULL)
    AND ("thirdPartyName" IS NULL) = ("thirdPartyAddress" IS NULL)
    AND ("thirdPartyName" IS NULL OR "kind" = 'DOCUMENT')
  ),
  ADD CONSTRAINT "PreparationOrder_kind_check" CHECK (
    ("kind" = 'DOCUMENT') = ("documentKind" IS NOT NULL)
    AND ("requestId" IS NULL OR "briefId" IS NULL)
    AND (COALESCE("requestId", "briefId") IS NULL) = ("requesterPartyId" IS NULL)
    AND ("requesterPartyId" IS NULL OR "kind" = 'DOCUMENT')
    -- Another than the parties is reached by a written request alone (art. 122); a party, of the judge's own motion too (art. 105).
    AND ("thirdPartyName" IS NULL OR "requesterPartyId" IS NOT NULL)
    AND "requesterPartyId" IS DISTINCT FROM "partyId"
    AND ("kind" = 'ORIGINAL') = (cardinality("documentIds") > 0)
    AND ("kind" = 'FEE') = ("amountCents" IS NOT NULL)
    AND ("amountCents" IS NULL OR "amountCents" > 0)
  ),
  ADD CONSTRAINT "PreparationOrder_answer_check" CHECK (
    ("answeredAt" IS NULL) = ("answerMode" IS NULL)
    AND ("answeredAt" IS NULL) = ("answeredByUserId" IS NULL)
    AND ("answeredAt" IS NULL OR "partyId" IS NOT NULL)
    AND ("answerMode" IS NULL
      OR ("kind" = 'DOCUMENT' AND "answerMode" = 'IMPEDIMENT' AND "answerText" IS NOT NULL)
      OR ("kind" = 'ORIGINAL' AND "answerMode" IN ('REGISTRY', 'REGISTERED_MAIL') AND "answerOn" IS NOT NULL)
      OR ("kind" = 'ORIGINAL' AND "answerMode" = 'UNAVAILABLE' AND "answerText" IS NOT NULL))
  ),
  ADD CONSTRAINT "PreparationOrder_completion_check" CHECK (
    ("completedAt" IS NULL) = ("completedOn" IS NULL)
    AND ("completedAt" IS NULL) = ("completedByUserId" IS NULL)
    AND ("resultDocumentId" IS NOT NULL) = ("kind" = 'DOCUMENT' AND "completedAt" IS NOT NULL)
    AND ("paymentId" IS NOT NULL) = ("kind" = 'FEE' AND "completedAt" IS NOT NULL)
    AND ("kind" <> 'ORIGINAL' OR ("originalLocation" IS NOT NULL) = ("completedAt" IS NOT NULL))
    AND ("thirdPartyServedOn" IS NULL OR "thirdPartyName" IS NOT NULL)
    AND ("supersededAt" IS NULL OR ("completedAt" IS NULL AND "kind" = 'FEE'))
  );

CREATE UNIQUE INDEX "PreparationOrder_fee_pending" ON "PreparationOrder"("partyId") WHERE "kind" = 'FEE' AND "completedAt" IS NULL AND "supersededAt" IS NULL;

-- What an order names is of the very file: the request it grants, made by the same party on the same holder, the brief, the
-- documents whose originals are asked for, filed by the party it is addressed to.
CREATE FUNCTION preparation_order_file() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."requestId" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "ProductionRequest" r WHERE r.id = NEW."requestId" AND r."caseFileId" = NEW."caseFileId" AND r."partyId" = NEW."requesterPartyId"
      AND r."holderPartyId" IS NOT DISTINCT FROM NEW."partyId") THEN
    RAISE EXCEPTION 'PreparationOrder_file: the request is of another file, party or holder' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."briefId" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "Brief" b WHERE b.id = NEW."briefId" AND b."caseFileId" = NEW."caseFileId" AND b."partyId" = NEW."requesterPartyId") THEN
    RAISE EXCEPTION 'PreparationOrder_file: the brief is of another file or party' USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM unnest(NEW."documentIds") d(id) WHERE NOT EXISTS (
    SELECT 1 FROM "Document" x WHERE x.id = d.id AND x."caseFileId" = NEW."caseFileId" AND x."depositedByPartyId" = NEW."partyId")) THEN
    RAISE EXCEPTION 'PreparationOrder_file: a document is of another file or party' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "PreparationOrder_file" BEFORE INSERT ON "PreparationOrder" FOR EACH ROW EXECUTE FUNCTION preparation_order_file();

-- What is written never changes, and each later step is written once (expert_step_guard, lot 4و).
CREATE TRIGGER "ProductionRequest_guard" BEFORE UPDATE OR DELETE ON "ProductionRequest" FOR EACH ROW EXECUTE FUNCTION expert_step_guard('{decidedAt,granted,refusalReason,refusalDocumentId}');
CREATE TRIGGER "PreparationOrder_guard" BEFORE UPDATE OR DELETE ON "PreparationOrder" FOR EACH ROW EXECUTE FUNCTION expert_step_guard('{thirdPartyServedOn,answeredAt,answeredByUserId,answerMode,answerOn,answerText,completedAt,completedByUserId,completedOn,resultDocumentId,originalLocation,paymentId,supersededAt}');

-- A warning to complete a fee may be on its way when another takes its place (review R4H-1): the guard of lot 4و, extended to it.
CREATE OR REPLACE FUNCTION envelope_superseded_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."supersededAt" IS NOT NULL AND NEW."supersededAt" IS DISTINCT FROM OLD."supersededAt" THEN
    RAISE EXCEPTION 'Envelope_superseded_guard: the mark of envelope % is written once', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."supersededAt" IS NULL AND NEW."supersededAt" IS NOT NULL AND (
       OLD."purpose" NOT IN ('SUMMONS', 'EXPERT_SUMMONS', 'EXPERT_SUMMONS_COUNSEL', 'FEE_WARNING')
    OR OLD."dispatchedAt" IS NULL
    OR OLD."status"::text NOT IN ('DISPATCHED', 'IN_PROGRESS', 'CERTIFICATE_FILED', 'REFUSED')
    OR OLD."deemedServedAt" IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'Envelope_superseded_guard: envelope % is neither a summons nor a fee warning on its way', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
