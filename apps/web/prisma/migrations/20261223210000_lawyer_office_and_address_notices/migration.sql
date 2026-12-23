-- Phase 4, lot 4ي (docs/phases/phase-4.md; arts. 77, 78, 353 and 625; س28, س120, س121): the lawyer's accounts and the change of address.
--   - Organization.firmKind, RoleAssignment.firmManager: a law firm is an office or a professional civil company, a lawyer may manage it.
--   - AssistantDelegation: a lawyer opens his files to an assistant of his own firm; written once, ended once, one running per pair.
--   - FilingDraft.preparedByUserId, BriefDraft.preparedByUserId: the assistant who prepares a draft for its owner, set on its creation only.
--   - AddressNotice: what a lawyer notified of his client's address in one file, never changed; its printed receipt set once.
--
-- Expands only: new types, new nullable columns, a column with a default, two new tables.

-- CreateEnum
CREATE TYPE "LawFirmKind" AS ENUM ('OFFICE', 'PROFESSIONAL_COMPANY');

-- CreateEnum
CREATE TYPE "DelegationEndReason" AS ENUM ('LAWYER', 'FIRM_MANAGER', 'CAPACITY_LOST', 'FIRM_CHANGED');

-- CreateEnum
CREATE TYPE "AddressNoticeChange" AS ENUM ('PLACE', 'EMAIL', 'ELECTED');

-- AlterTable
ALTER TABLE "Organization" ADD COLUMN     "firmKind" "LawFirmKind";

-- AlterTable
ALTER TABLE "RoleAssignment" ADD COLUMN     "firmManager" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "FilingDraft" ADD COLUMN     "preparedByUserId" UUID;

-- AlterTable
ALTER TABLE "BriefDraft" ADD COLUMN     "preparedByUserId" UUID;

-- CreateTable
CREATE TABLE "AssistantDelegation" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "lawyerAssignmentId" UUID NOT NULL,
    "lawyerUserId" UUID NOT NULL,
    "assistantAssignmentId" UUID NOT NULL,
    "assistantUserId" UUID NOT NULL,
    "grantedAt" TIMESTAMPTZ(3) NOT NULL,
    "endedAt" TIMESTAMPTZ(3),
    "endedByUserId" UUID,
    "endReason" "DelegationEndReason",

    CONSTRAINT "AssistantDelegation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AddressNotice" (
    "id" UUID NOT NULL,
    "noticeId" UUID NOT NULL,
    "caseFileId" UUID NOT NULL,
    "partyId" UUID NOT NULL,
    "lawyerUserId" UUID NOT NULL,
    "change" "AddressNoticeChange" NOT NULL,
    "addressId" UUID NOT NULL,
    "files" INTEGER NOT NULL,
    "filedAt" TIMESTAMPTZ(3) NOT NULL,
    "documentId" UUID,

    CONSTRAINT "AddressNotice_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AssistantDelegation_assistantAssignmentId_idx" ON "AssistantDelegation"("assistantAssignmentId");

-- CreateIndex
CREATE INDEX "AssistantDelegation_lawyerAssignmentId_idx" ON "AssistantDelegation"("lawyerAssignmentId");

-- CreateIndex
CREATE INDEX "AssistantDelegation_organizationId_idx" ON "AssistantDelegation"("organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "AddressNotice_addressId_key" ON "AddressNotice"("addressId");

-- CreateIndex
CREATE UNIQUE INDEX "AddressNotice_documentId_key" ON "AddressNotice"("documentId");

-- CreateIndex
CREATE INDEX "AddressNotice_caseFileId_idx" ON "AddressNotice"("caseFileId");

-- CreateIndex
CREATE UNIQUE INDEX "AddressNotice_noticeId_caseFileId_key" ON "AddressNotice"("noticeId", "caseFileId");

-- AddForeignKey
ALTER TABLE "AssistantDelegation" ADD CONSTRAINT "AssistantDelegation_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AssistantDelegation" ADD CONSTRAINT "AssistantDelegation_lawyerAssignmentId_fkey" FOREIGN KEY ("lawyerAssignmentId") REFERENCES "RoleAssignment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AssistantDelegation" ADD CONSTRAINT "AssistantDelegation_assistantAssignmentId_fkey" FOREIGN KEY ("assistantAssignmentId") REFERENCES "RoleAssignment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AddressNotice" ADD CONSTRAINT "AddressNotice_caseFileId_fkey" FOREIGN KEY ("caseFileId") REFERENCES "CaseFile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AddressNotice" ADD CONSTRAINT "AddressNotice_partyId_caseFileId_fkey" FOREIGN KEY ("partyId", "caseFileId") REFERENCES "CaseParty"("id", "caseFileId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AddressNotice" ADD CONSTRAINT "AddressNotice_addressId_fkey" FOREIGN KEY ("addressId") REFERENCES "PartyAddress"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


ALTER TABLE "Organization" ADD CONSTRAINT "Organization_firm_kind" CHECK ("firmKind" IS NULL OR "kind" = 'LAW_FIRM');
ALTER TABLE "RoleAssignment" ADD CONSTRAINT "RoleAssignment_firm_manager" CHECK (NOT "firmManager" OR ("role" = 'LAWYER' AND "organizationId" IS NOT NULL));

CREATE UNIQUE INDEX "AssistantDelegation_running_key" ON "AssistantDelegation"("lawyerAssignmentId", "assistantAssignmentId") WHERE "endedAt" IS NULL;
ALTER TABLE "AssistantDelegation" ADD CONSTRAINT "AssistantDelegation_end" CHECK (("endedAt" IS NULL) = ("endReason" IS NULL) AND ("endedByUserId" IS NULL OR "endedAt" IS NOT NULL));

-- Between a lawyer and an assistant of one law firm, each capacity standing when it is granted, and of the users it names.
CREATE FUNCTION assistant_delegation_firm() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "Organization" o WHERE o."id" = NEW."organizationId" AND o."kind" = 'LAW_FIRM')
     OR NOT EXISTS (SELECT 1 FROM "RoleAssignment" r WHERE r."id" = NEW."lawyerAssignmentId" AND r."userId" = NEW."lawyerUserId" AND r."role" = 'LAWYER' AND r."organizationId" = NEW."organizationId" AND r."revokedAt" IS NULL)
     OR NOT EXISTS (SELECT 1 FROM "RoleAssignment" r WHERE r."id" = NEW."assistantAssignmentId" AND r."userId" = NEW."assistantUserId" AND r."role" = 'LAWYER_ASSISTANT' AND r."organizationId" = NEW."organizationId" AND r."revokedAt" IS NULL) THEN
    RAISE EXCEPTION 'AssistantDelegation_firm: a lawyer delegates an assistant of his own firm' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "AssistantDelegation_firm" BEFORE INSERT ON "AssistantDelegation" FOR EACH ROW EXECUTE FUNCTION assistant_delegation_firm();

-- What is written never changes, and each later step is written once (expert_step_guard, lot 4و).
CREATE TRIGGER "AssistantDelegation_guard" BEFORE UPDATE OR DELETE ON "AssistantDelegation" FOR EACH ROW EXECUTE FUNCTION expert_step_guard('{endedAt,endedByUserId,endReason}');
CREATE TRIGGER "AddressNotice_guard" BEFORE UPDATE OR DELETE ON "AddressNotice" FOR EACH ROW EXECUTE FUNCTION expert_step_guard('{documentId}');

-- The address and the receipt of a notice are of its own party and file.
CREATE FUNCTION address_notice_file() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "PartyAddress" a WHERE a."id" = NEW."addressId" AND a."partyId" = NEW."partyId") THEN
    RAISE EXCEPTION 'AddressNotice_file: the address is of another party' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."documentId" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "Document" d WHERE d."id" = NEW."documentId" AND d."caseFileId" = NEW."caseFileId") THEN
    RAISE EXCEPTION 'AddressNotice_file: the receipt is of another file' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "AddressNotice_file" BEFORE INSERT OR UPDATE ON "AddressNotice" FOR EACH ROW EXECUTE FUNCTION address_notice_file();

CREATE FUNCTION draft_prepared_by_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."preparedByUserId" IS DISTINCT FROM OLD."preparedByUserId" THEN
    RAISE EXCEPTION '%_prepared_by_guard: who prepares a draft is set on its creation only', TG_TABLE_NAME USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "FilingDraft_prepared_by_guard" BEFORE UPDATE ON "FilingDraft" FOR EACH ROW EXECUTE FUNCTION draft_prepared_by_guard();
CREATE TRIGGER "BriefDraft_prepared_by_guard" BEFORE UPDATE ON "BriefDraft" FOR EACH ROW EXECUTE FUNCTION draft_prepared_by_guard();
