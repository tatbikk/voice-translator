-- Phase 4, lot 4د: «الأمر بإجراء تحقيق», its service, the deposit of its sum at the court's cashier, the other party
-- authorized, the measure abandoned, held or withdrawn; the simulated roll of experts; the legal-aid decisions
-- registered (arts. 78, 105, 116 to 119 and 123; decision 147, answers to س106 and س47).
--   - Investigation: its source, the party that asked for it, its numbered points, its signed order, the date of the
--     panel's preliminary judgment, the roll entry of its expert, the legal-aid decision of the party charged, the payment
--     of its deposit, the other party authorized, and how it ended (abandoned, withdrawn or held, with its minutes);
--     each written once (trigger Investigation_guard), one end at most.
--   - ExpertRollEntry: the simulated roll of judicial experts by specialty (ت-222), read only at runtime.
--   - LegalAidGrant: the legal-aid decisions registered for a party in a case (س47), read only at runtime.
--   - Envelope.personal: served on the party itself, never at its counsel's office (art. 78; س106).
--
-- Expands only: new tables, and columns with defaults or nullable that the running version never reads.

CREATE TABLE "ExpertRollEntry" (
    "id" UUID NOT NULL,
    "fullName" TEXT NOT NULL,
    "specialty" TEXT NOT NULL,
    "userId" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "ExpertRollEntry_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ExpertRollEntry_userId_key" ON "ExpertRollEntry"("userId");
CREATE INDEX "ExpertRollEntry_specialty_idx" ON "ExpertRollEntry"("specialty");
ALTER TABLE "ExpertRollEntry" ADD CONSTRAINT "ExpertRollEntry_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "LegalAidGrant" (
    "id" UUID NOT NULL,
    "caseFileId" UUID NOT NULL,
    "partyId" UUID NOT NULL,
    "reference" TEXT NOT NULL,
    "grantedOn" DATE NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "LegalAidGrant_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "LegalAidGrant_caseFileId_reference_key" ON "LegalAidGrant"("caseFileId", "reference");
ALTER TABLE "LegalAidGrant" ADD CONSTRAINT "LegalAidGrant_caseFileId_fkey" FOREIGN KEY ("caseFileId") REFERENCES "CaseFile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "LegalAidGrant" ADD CONSTRAINT "LegalAidGrant_partyId_fkey" FOREIGN KEY ("partyId") REFERENCES "CaseParty"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "Envelope" ADD COLUMN "personal" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "Investigation"
    ADD COLUMN "source" TEXT NOT NULL DEFAULT 'ORDER',
    ADD COLUMN "requestedByPartyId" UUID,
    ADD COLUMN "points" JSONB,
    ADD COLUMN "orderDocumentId" UUID,
    ADD COLUMN "judgmentDate" DATE,
    ADD COLUMN "expertRollEntryId" UUID,
    ADD COLUMN "legalAidGrantId" UUID,
    ADD COLUMN "depositDueFrom" TIMESTAMPTZ(3),
    ADD COLUMN "depositPaymentId" UUID,
    ADD COLUMN "otherDepositPartyId" UUID,
    ADD COLUMN "abandonedAt" TIMESTAMPTZ(3),
    ADD COLUMN "withdrawnAt" TIMESTAMPTZ(3),
    ADD COLUMN "heldAt" TIMESTAMPTZ(3),
    ADD COLUMN "heldOn" DATE,
    ADD COLUMN "endDocumentId" UUID;
CREATE UNIQUE INDEX "Investigation_orderDocumentId_key" ON "Investigation"("orderDocumentId");
CREATE UNIQUE INDEX "Investigation_depositPaymentId_key" ON "Investigation"("depositPaymentId");
ALTER TABLE "Investigation" ADD CONSTRAINT "Investigation_orderDocumentId_fkey" FOREIGN KEY ("orderDocumentId") REFERENCES "Document"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Investigation" ADD CONSTRAINT "Investigation_endDocumentId_fkey" FOREIGN KEY ("endDocumentId") REFERENCES "Document"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Investigation" ADD CONSTRAINT "Investigation_expertRollEntryId_fkey" FOREIGN KEY ("expertRollEntryId") REFERENCES "ExpertRollEntry"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Investigation" ADD CONSTRAINT "Investigation_legalAidGrantId_fkey" FOREIGN KEY ("legalAidGrantId") REFERENCES "LegalAidGrant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Investigation" ADD CONSTRAINT "Investigation_depositPaymentId_fkey" FOREIGN KEY ("depositPaymentId") REFERENCES "Payment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- Who is charged with the sum, and who was authorized to deposit it, are parties: the facts DEPOSIT_DUE and
-- DEPOSIT_AUTHORIZED are read from the measure under way through them, never stored.
ALTER TABLE "Investigation" ADD CONSTRAINT "Investigation_depositPartyId_fkey" FOREIGN KEY ("depositPartyId") REFERENCES "CaseParty"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Investigation" ADD CONSTRAINT "Investigation_otherDepositPartyId_fkey" FOREIGN KEY ("otherDepositPartyId") REFERENCES "CaseParty"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "Investigation_depositPartyId_idx" ON "Investigation"("depositPartyId");
-- A party under legal aid owes no sum (art. 119); a measure ends once, one way.
ALTER TABLE "Investigation" ADD CONSTRAINT "Investigation_legal_aid_no_sum" CHECK ("legalAidGrantId" IS NULL OR "depositAmountCents" IS NULL);
ALTER TABLE "Investigation" ADD CONSTRAINT "Investigation_sum_positive" CHECK ("depositAmountCents" IS NULL OR "depositAmountCents" > 0);
ALTER TABLE "Investigation" ADD CONSTRAINT "Investigation_one_end" CHECK (
  (("abandonedAt" IS NOT NULL)::int + ("withdrawnAt" IS NOT NULL)::int + ("heldAt" IS NOT NULL)::int) <= 1
);

-- A measure under way before this migration keeps its party charged as it was stored: due from its limit's start.
UPDATE "Investigation" i SET "depositDueFrom" = l."startsAt"
  FROM (SELECT "caseFileId", "partyId", max("startsAt") AS "startsAt" FROM "TimeLimit" WHERE "ruleCode" = 'INVESTIGATION_DEPOSIT' GROUP BY 1, 2) l
 WHERE l."caseFileId" = i."caseFileId" AND l."partyId" = i."depositPartyId" AND i.latest AND i."depositedAt" IS NULL;

-- What the order wrote never changes; what follows it is written once (the deposit, its payment, the other party
-- authorized, the end of the measure and its document).
CREATE OR REPLACE FUNCTION investigation_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."orderDocumentId" IS NOT NULL AND (NEW."id", NEW."caseFileId", NEW."kind", NEW."source", NEW."requestedByPartyId", NEW."points", NEW."orderDocumentId",
       NEW."judgmentDate", NEW."expertRollEntryId", NEW."expertUserId", NEW."depositAmountCents", NEW."depositPartyId", NEW."legalAidGrantId", NEW."createdAt")
     IS DISTINCT FROM
     (OLD."id", OLD."caseFileId", OLD."kind", OLD."source", OLD."requestedByPartyId", OLD."points", OLD."orderDocumentId",
       OLD."judgmentDate", OLD."expertRollEntryId", OLD."expertUserId", OLD."depositAmountCents", OLD."depositPartyId", OLD."legalAidGrantId", OLD."createdAt") THEN
    RAISE EXCEPTION 'Investigation_guard: the order of investigation % never changes', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  IF (OLD."depositDueFrom" IS NOT NULL AND NEW."depositDueFrom" IS DISTINCT FROM OLD."depositDueFrom")
     OR (OLD."depositedAt" IS NOT NULL AND NEW."depositedAt" IS DISTINCT FROM OLD."depositedAt")
     OR (OLD."depositPaymentId" IS NOT NULL AND NEW."depositPaymentId" IS DISTINCT FROM OLD."depositPaymentId")
     OR (OLD."otherDepositPartyId" IS NOT NULL AND NEW."otherDepositPartyId" IS DISTINCT FROM OLD."otherDepositPartyId")
     OR (OLD."abandonedAt" IS NOT NULL AND NEW."abandonedAt" IS DISTINCT FROM OLD."abandonedAt")
     OR (OLD."withdrawnAt" IS NOT NULL AND NEW."withdrawnAt" IS DISTINCT FROM OLD."withdrawnAt")
     OR (OLD."heldAt" IS NOT NULL AND NEW."heldAt" IS DISTINCT FROM OLD."heldAt")
     OR (OLD."heldOn" IS NOT NULL AND NEW."heldOn" IS DISTINCT FROM OLD."heldOn")
     OR (OLD."endDocumentId" IS NOT NULL AND NEW."endDocumentId" IS DISTINCT FROM OLD."endDocumentId") THEN
    RAISE EXCEPTION 'Investigation_guard: investigation % is deposited, authorized and ended once', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "Investigation_guard" BEFORE UPDATE ON "Investigation" FOR EACH ROW EXECUTE FUNCTION investigation_guard();
