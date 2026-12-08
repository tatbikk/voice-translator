-- Phase 3, lot 3 (decisions 87 and 113): the assignment of the rapporteur.
--   1. The rule tables may hold the distribution rule (rules/distribution.json).
--   2. CourtDelegation: the judge the president delegates to assign, from a start
--      to an end; only its end may be written, once, and it is never deleted.
--   3. RapporteurAssignment: every assignment and change of a rapporteur, with the
--      proposal of the rule, the reason of a departure and who acted; written
--      once, never changed nor deleted.
--
-- Expands only: two new tables and a wider check. The running version reads
-- neither table and writes no rule of the new kind.

ALTER TABLE "RuleSet"
  DROP CONSTRAINT "RuleSet_kind_check",
  ADD CONSTRAINT "RuleSet_kind_check"
    CHECK ("kind" IN ('TIME_LIMITS', 'FEES', 'HOLIDAYS', 'INTEREST', 'CASE_TYPES', 'DISTRICTS', 'REFERRALS', 'JURISDICTION', 'DISTRIBUTION'));

-- CreateTable
CREATE TABLE "CourtDelegation" (
    "id" UUID NOT NULL,
    "courtId" UUID NOT NULL,
    "grantedByUserId" UUID NOT NULL,
    "grantedByRoleAssignmentId" UUID NOT NULL,
    "deputyUserId" UUID NOT NULL,
    "startsAt" TIMESTAMPTZ(3) NOT NULL,
    "endsAt" TIMESTAMPTZ(3) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL,
    "endedAt" TIMESTAMPTZ(3),
    "endedByUserId" UUID,

    CONSTRAINT "CourtDelegation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RapporteurAssignment" (
    "id" UUID NOT NULL,
    "caseFileId" UUID NOT NULL,
    "courtId" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "proposedUserId" UUID,
    "proposalReason" TEXT,
    "assignedUserId" UUID NOT NULL,
    "assignedPanelId" UUID,
    "previousUserId" UUID,
    "reason" TEXT,
    "ruleSetId" UUID,
    "actorUserId" UUID NOT NULL,
    "actorRoleAssignmentId" UUID NOT NULL,
    "delegationId" UUID,
    "documentId" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "RapporteurAssignment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CourtDelegation_courtId_deputyUserId_idx" ON "CourtDelegation"("courtId", "deputyUserId");

-- CreateIndex
CREATE INDEX "RapporteurAssignment_courtId_createdAt_idx" ON "RapporteurAssignment"("courtId", "createdAt");

-- CreateIndex
CREATE INDEX "RapporteurAssignment_caseFileId_idx" ON "RapporteurAssignment"("caseFileId");

-- AddForeignKey
ALTER TABLE "CourtDelegation" ADD CONSTRAINT "CourtDelegation_courtId_fkey" FOREIGN KEY ("courtId") REFERENCES "Court"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CourtDelegation" ADD CONSTRAINT "CourtDelegation_grantedByUserId_fkey" FOREIGN KEY ("grantedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CourtDelegation" ADD CONSTRAINT "CourtDelegation_grantedByRoleAssignmentId_fkey" FOREIGN KEY ("grantedByRoleAssignmentId") REFERENCES "RoleAssignment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CourtDelegation" ADD CONSTRAINT "CourtDelegation_deputyUserId_fkey" FOREIGN KEY ("deputyUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CourtDelegation" ADD CONSTRAINT "CourtDelegation_endedByUserId_fkey" FOREIGN KEY ("endedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RapporteurAssignment" ADD CONSTRAINT "RapporteurAssignment_caseFileId_fkey" FOREIGN KEY ("caseFileId") REFERENCES "CaseFile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RapporteurAssignment" ADD CONSTRAINT "RapporteurAssignment_courtId_fkey" FOREIGN KEY ("courtId") REFERENCES "Court"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RapporteurAssignment" ADD CONSTRAINT "RapporteurAssignment_assignedUserId_fkey" FOREIGN KEY ("assignedUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RapporteurAssignment" ADD CONSTRAINT "RapporteurAssignment_assignedPanelId_fkey" FOREIGN KEY ("assignedPanelId") REFERENCES "Panel"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RapporteurAssignment" ADD CONSTRAINT "RapporteurAssignment_ruleSetId_fkey" FOREIGN KEY ("ruleSetId") REFERENCES "RuleSet"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RapporteurAssignment" ADD CONSTRAINT "RapporteurAssignment_actorRoleAssignmentId_fkey" FOREIGN KEY ("actorRoleAssignmentId") REFERENCES "RoleAssignment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RapporteurAssignment" ADD CONSTRAINT "RapporteurAssignment_delegationId_fkey" FOREIGN KEY ("delegationId") REFERENCES "CourtDelegation"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RapporteurAssignment" ADD CONSTRAINT "RapporteurAssignment_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- The delegation: an end after its start, never the president himself, an end written with who wrote it.
ALTER TABLE "CourtDelegation"
  ADD CONSTRAINT "CourtDelegation_period_check" CHECK ("endsAt" > "startsAt"),
  ADD CONSTRAINT "CourtDelegation_deputy_check" CHECK ("deputyUserId" <> "grantedByUserId"),
  ADD CONSTRAINT "CourtDelegation_ended_check" CHECK (("endedAt" IS NULL) = ("endedByUserId" IS NULL));

CREATE FUNCTION "court_delegation_guard"() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a delegation is never deleted';
  END IF;
  IF OLD."endedAt" IS NOT NULL
     OR NEW."endedAt" IS NULL
     OR (NEW."id", NEW."courtId", NEW."grantedByUserId", NEW."grantedByRoleAssignmentId", NEW."deputyUserId", NEW."startsAt", NEW."endsAt", NEW."createdAt")
        IS DISTINCT FROM
        (OLD."id", OLD."courtId", OLD."grantedByUserId", OLD."grantedByRoleAssignmentId", OLD."deputyUserId", OLD."startsAt", OLD."endsAt", OLD."createdAt") THEN
    RAISE EXCEPTION 'a delegation changes only by its end, written once';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "court_delegation_guard"
  BEFORE UPDATE OR DELETE ON "CourtDelegation"
  FOR EACH ROW EXECUTE FUNCTION "court_delegation_guard"();

-- The assignment log: its kinds and reasons, a reason for every departure and change, «تعيين» only of the proposal.
ALTER TABLE "RapporteurAssignment"
  ADD CONSTRAINT "RapporteurAssignment_kind_check" CHECK ("kind" IN ('CONFIRM', 'OTHER', 'CHANGE')),
  ADD CONSTRAINT "RapporteurAssignment_proposalReason_check"
    CHECK ("proposalReason" IS NULL OR "proposalReason" IN ('NEXT_IN_ROTATION', 'LEAST_LOADED', 'NO_CANDIDATE')),
  ADD CONSTRAINT "RapporteurAssignment_reason_check"
    CHECK ("kind" = 'CONFIRM' OR (length(btrim("reason")) > 0 AND length("reason") <= 2000)),
  ADD CONSTRAINT "RapporteurAssignment_confirm_check"
    CHECK ("kind" <> 'CONFIRM' OR ("proposedUserId" IS NOT NULL AND "assignedUserId" = "proposedUserId" AND "reason" IS NULL)),
  ADD CONSTRAINT "RapporteurAssignment_change_check"
    CHECK ("kind" <> 'CHANGE' OR ("previousUserId" IS NOT NULL AND "previousUserId" <> "assignedUserId"));

CREATE FUNCTION "rapporteur_assignment_append_only"() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'the assignment log is append-only';
END;
$$;

CREATE TRIGGER "rapporteur_assignment_append_only"
  BEFORE UPDATE OR DELETE ON "RapporteurAssignment"
  FOR EACH ROW EXECUTE FUNCTION "rapporteur_assignment_append_only"();

CREATE TRIGGER "rapporteur_assignment_no_truncate"
  BEFORE TRUNCATE ON "RapporteurAssignment"
  FOR EACH STATEMENT EXECUTE FUNCTION "rapporteur_assignment_append_only"();
