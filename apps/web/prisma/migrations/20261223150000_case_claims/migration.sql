-- Phase 4, lot 4ط (docs/phases/phase-4.md; arts. 26, 69, 173, 176 and 619; س117 to س119): the claims filed in the course of a case.
--   - BriefKind: the counter claim, the incidental claim, the additional and the corrective application are kinds of brief.
--   - BriefDraft.claims: what its author claims, stated one by one, until the brief is filed.
--   - Claim.briefId, FeeAssessment.briefId and Payment.briefId: the brief that filed the claim, whose claims the fee was computed
--     on, and whose fee was paid; null for those of the application. Each is of the very file of its brief.
--   - A claim filed by a brief is written once, with who makes it (triggers Claim_guard and ClaimParty_guard).
--
-- Expands only: new values, new nullable columns, a column with a default.

ALTER TYPE "BriefKind" ADD VALUE 'COUNTER_CLAIM';
ALTER TYPE "BriefKind" ADD VALUE 'INCIDENTAL_CLAIM';
ALTER TYPE "BriefKind" ADD VALUE 'ADDITIONAL_APPLICATION';
ALTER TYPE "BriefKind" ADD VALUE 'CORRECTIVE_APPLICATION';

ALTER TABLE "BriefDraft" ADD COLUMN "claims" JSONB NOT NULL DEFAULT '[]';

ALTER TABLE "Claim" ADD COLUMN "briefId" UUID;
CREATE INDEX "Claim_briefId_idx" ON "Claim"("briefId");
ALTER TABLE "Claim" ADD CONSTRAINT "Claim_briefId_fkey" FOREIGN KEY ("briefId") REFERENCES "Brief"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- The application's claims alone are the principal ones (art. 176).
ALTER TABLE "Claim" ADD CONSTRAINT "Claim_brief_not_principal" CHECK ("briefId" IS NULL OR "category" <> 'PRINCIPAL');

ALTER TABLE "FeeAssessment" ADD COLUMN "briefId" UUID;
CREATE UNIQUE INDEX "FeeAssessment_briefId_key" ON "FeeAssessment"("briefId");
ALTER TABLE "FeeAssessment" ADD CONSTRAINT "FeeAssessment_briefId_fkey" FOREIGN KEY ("briefId") REFERENCES "Brief"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- One payment for the claims of a brief.
ALTER TABLE "Payment" ADD COLUMN "briefId" UUID;
CREATE UNIQUE INDEX "Payment_briefId_key" ON "Payment"("briefId");
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_briefId_fkey" FOREIGN KEY ("briefId") REFERENCES "Brief"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_claim_fee_brief" CHECK (("purpose" = 'CLAIM_FEE') = ("briefId" IS NOT NULL));

CREATE FUNCTION brief_record_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."briefId" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "Brief" b WHERE b."id" = NEW."briefId" AND b."caseFileId" = NEW."caseFileId") THEN
    RAISE EXCEPTION 'Brief_record_guard: % % names a brief of another file', TG_TABLE_NAME, NEW."id" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "Claim_brief_record_guard" BEFORE INSERT ON "Claim" FOR EACH ROW EXECUTE FUNCTION brief_record_guard();
CREATE TRIGGER "FeeAssessment_brief_record_guard" BEFORE INSERT ON "FeeAssessment" FOR EACH ROW EXECUTE FUNCTION brief_record_guard();
CREATE TRIGGER "Payment_brief_record_guard" BEFORE INSERT ON "Payment" FOR EACH ROW EXECUTE FUNCTION brief_record_guard();

CREATE FUNCTION claim_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."briefId" IS NOT NULL THEN
    RAISE EXCEPTION 'Claim_guard: claim % filed by a brief is written once', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW."briefId" IS NOT NULL THEN
    RAISE EXCEPTION 'Claim_guard: the brief of claim % is set on its insertion only', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;
CREATE TRIGGER "Claim_guard" BEFORE UPDATE OR DELETE ON "Claim" FOR EACH ROW EXECUTE FUNCTION claim_guard();

CREATE FUNCTION claim_party_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM "Claim" c WHERE c."id" = OLD."claimId" AND c."briefId" IS NOT NULL) THEN
    RAISE EXCEPTION 'Claim_guard: who makes claim % is written once', OLD."claimId" USING ERRCODE = 'check_violation';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;
CREATE TRIGGER "ClaimParty_guard" BEFORE UPDATE OR DELETE ON "ClaimParty" FOR EACH ROW EXECUTE FUNCTION claim_party_guard();
