-- Phase 3, lot 7 (docs/phases/phase-3.md; arts. 606, 626 and 627; conception, lines 399 and 405; questions 101 to 104):
--   - the account's e-mail and phone verified by a confirmation code, kept as its MAC only; «قبول التبليغ الإلكتروني»
--     from the account, once;
--   - the space of public-law persons: its contacts, its sub-accounts (units), the unit and the deputy for service of
--     its staff, the allocation of its files to its units, and the first opening of each served document.
--
-- Expands only: new enums, nullable columns or columns with a default, new tables, new guards on what the running
-- version never writes.

-- CreateEnum
CREATE TYPE "OrganizationUnitKind" AS ENUM ('LEGAL_SERVICE', 'REGIONAL_DIRECTORATE');

-- CreateEnum
CREATE TYPE "ContactVerificationPurpose" AS ENUM ('VERIFY', 'CHANGE', 'ORGANIZATION');

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "eServiceAcceptedAt" TIMESTAMPTZ(3),
ADD COLUMN     "emailVerifiedAt" TIMESTAMPTZ(3),
ADD COLUMN     "phoneVerifiedAt" TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "RoleAssignment" ADD COLUMN     "organizationUnitId" UUID,
ADD COLUMN     "serviceDeputy" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "OrganizationUnit" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "kind" "OrganizationUnitKind" NOT NULL,
    "createdByUserId" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "OrganizationUnit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OrganizationContact" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "channel" "MessageChannel" NOT NULL,
    "value" TEXT NOT NULL,
    "createdByUserId" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL,
    "verifiedAt" TIMESTAMPTZ(3),

    CONSTRAINT "OrganizationContact_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OrganizationCaseAllocation" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "caseFileId" UUID NOT NULL,
    "unitId" UUID,
    "allocatedByUserId" UUID NOT NULL,
    "allocatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "OrganizationCaseAllocation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ContactVerification" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "purpose" "ContactVerificationPurpose" NOT NULL,
    "channel" "MessageChannel" NOT NULL,
    "value" TEXT NOT NULL,
    "organizationContactId" UUID,
    "codeMac" CHAR(64) NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMPTZ(3) NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "consumedAt" TIMESTAMPTZ(3),
    "voidedAt" TIMESTAMPTZ(3),

    CONSTRAINT "ContactVerification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DocumentOpening" (
    "id" UUID NOT NULL,
    "documentId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "openedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "DocumentOpening_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "OrganizationUnit_organizationId_idx" ON "OrganizationUnit"("organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "OrganizationUnit_id_organizationId_key" ON "OrganizationUnit"("id", "organizationId");

-- CreateIndex
CREATE INDEX "OrganizationContact_organizationId_idx" ON "OrganizationContact"("organizationId");

-- CreateIndex
CREATE INDEX "OrganizationCaseAllocation_caseFileId_idx" ON "OrganizationCaseAllocation"("caseFileId");

-- CreateIndex
CREATE UNIQUE INDEX "OrganizationCaseAllocation_organizationId_caseFileId_key" ON "OrganizationCaseAllocation"("organizationId", "caseFileId");

-- CreateIndex
CREATE INDEX "ContactVerification_userId_purpose_channel_idx" ON "ContactVerification"("userId", "purpose", "channel");

-- CreateIndex
CREATE INDEX "ContactVerification_organizationContactId_idx" ON "ContactVerification"("organizationContactId");

-- CreateIndex
CREATE UNIQUE INDEX "DocumentOpening_documentId_userId_key" ON "DocumentOpening"("documentId", "userId");

-- AddForeignKey
ALTER TABLE "OrganizationUnit" ADD CONSTRAINT "OrganizationUnit_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrganizationContact" ADD CONSTRAINT "OrganizationContact_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrganizationCaseAllocation" ADD CONSTRAINT "OrganizationCaseAllocation_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrganizationCaseAllocation" ADD CONSTRAINT "OrganizationCaseAllocation_caseFileId_fkey" FOREIGN KEY ("caseFileId") REFERENCES "CaseFile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrganizationCaseAllocation" ADD CONSTRAINT "OrganizationCaseAllocation_unitId_fkey" FOREIGN KEY ("unitId") REFERENCES "OrganizationUnit"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RoleAssignment" ADD CONSTRAINT "RoleAssignment_organizationUnitId_fkey" FOREIGN KEY ("organizationUnitId") REFERENCES "OrganizationUnit"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- A unit and its staff, or its allocated file, are of the same organisation (questions 103 and 104).
ALTER TABLE "OrganizationCaseAllocation" ADD CONSTRAINT "OrganizationCaseAllocation_unit_same_organization_fkey"
  FOREIGN KEY ("unitId", "organizationId") REFERENCES "OrganizationUnit"("id", "organizationId") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "RoleAssignment" ADD CONSTRAINT "RoleAssignment_unit_same_organization_fkey"
  FOREIGN KEY ("organizationUnitId", "organizationId") REFERENCES "OrganizationUnit"("id", "organizationId") ON DELETE RESTRICT ON UPDATE RESTRICT;
-- Only a staff member of the litigation service is attached to a unit or named deputy for service.
ALTER TABLE "RoleAssignment" ADD CONSTRAINT "RoleAssignment_unit_staff_check"
  CHECK (("organizationUnitId" IS NULL AND "serviceDeputy" = false) OR "role" = 'PUBLIC_ADMIN_LITIGATION');

-- The acceptance of electronic service is written once (art. 627; question 102: no withdrawal).
CREATE FUNCTION user_eservice_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."eServiceAcceptedAt" IS NOT NULL AND NEW."eServiceAcceptedAt" IS DISTINCT FROM OLD."eServiceAcceptedAt" THEN
    RAISE EXCEPTION 'User_eservice_guard: the acceptance of electronic service of account % is written once', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "User_eservice_guard"
  BEFORE UPDATE OF "eServiceAcceptedAt" ON "User"
  FOR EACH ROW EXECUTE FUNCTION user_eservice_guard();

-- A party's acceptance is written once as well.
CREATE FUNCTION party_eservice_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."eServiceAcceptedAt" IS NOT NULL AND NEW."eServiceAcceptedAt" IS DISTINCT FROM OLD."eServiceAcceptedAt" THEN
    RAISE EXCEPTION 'CaseParty_eservice_guard: the acceptance of electronic service of party % is written once', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "CaseParty_eservice_guard"
  BEFORE UPDATE OF "eServiceAcceptedAt" ON "CaseParty"
  FOR EACH ROW EXECUTE FUNCTION party_eservice_guard();

-- Review of lot 6ب, 6B-R-6 (F3-32): the printed document a bailiff's certificate receives is a document of the
-- envelope's file.
CREATE OR REPLACE FUNCTION delivery_certificate_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    -- The rapporteur draws its effect once: its outcome, the date it runs from, who and when; nothing else changes.
    IF OLD."outcome" IS NULL AND OLD."assessedAt" IS NULL AND NEW."outcome" IS NOT NULL AND NEW."assessedAt" IS NOT NULL
       AND (to_jsonb(NEW) - 'outcome' - 'occurredAt' - 'assessedAt' - 'assessedByUserId')
         = (to_jsonb(OLD) - 'outcome' - 'occurredAt' - 'assessedAt' - 'assessedByUserId') THEN
      RETURN NEW;
    END IF;
    -- A certificate of lot 6ب written by the bailiff receives its printed document once, a document of its file.
    IF OLD."source" = 'BAILIFF' AND OLD."documentId" IS NULL AND NEW."documentId" IS NOT NULL
       AND (to_jsonb(NEW) - 'documentId') = (to_jsonb(OLD) - 'documentId')
       AND EXISTS (SELECT 1 FROM "Document" d JOIN "Envelope" e ON e."caseFileId" = d."caseFileId" WHERE d."id" = NEW."documentId" AND e."id" = NEW."envelopeId") THEN
      RETURN NEW;
    END IF;
  END IF;
  RAISE EXCEPTION 'DeliveryCertificate_guard: certificate % is written once', OLD."id" USING ERRCODE = 'check_violation';
END;
$$;

-- F3-32: an envelope is never inserted accepted or started: its bailiff accepts it, then starts it, after.
CREATE FUNCTION envelope_insert_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."acceptedAt" IS NOT NULL OR NEW."startedAt" IS NOT NULL THEN
    RAISE EXCEPTION 'Envelope_insert_guard: envelope % is accepted and started by its bailiff, after it is written', NEW."id" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "Envelope_insert_guard"
  BEFORE INSERT ON "Envelope"
  FOR EACH ROW EXECUTE FUNCTION envelope_insert_guard();
