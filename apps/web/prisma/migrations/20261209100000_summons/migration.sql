-- Phase 3, lot 4و: «استدعاء الأطراف وتبليغ المقال الافتتاحي», «إعادة الاستدعاء» and «الأمر بالتبليغ بطريقة أخرى»
-- (arts. 81, 83 and 101; plan of lot 4, decisions 5, 6 and 7; memo rows 18, 44 and 45; decisions 85 and 86).
--   1. Envelope: the hearing a summons calls its party to, and the keyed hash of the summons code printed
--      in the summons (memo row 18): the code itself is never in the database. One hash, one envelope.
--   2. EnvelopeStatus SUPERSEDED: a summons still ready, superseded by a new summons of its party; it
--      never left the court and is never dispatched.
--   3. ServiceChannelOrder: «الأمر بالتبليغ بطريقة أخرى» for one party, written once, never changed nor
--      deleted (src/cli/db-roles.ts); the latest of a party governs its next summons. Never the bailiff,
--      which is the law's rule (art. 83). Its reason is in the signed order alone.
--
-- Expands only: nullable columns, an enum value, a new table. The running version writes none of them,
-- and reads no envelope by a status it does not know.

ALTER TYPE "EnvelopeStatus" ADD VALUE 'SUPERSEDED';

ALTER TABLE "Envelope"
  ADD COLUMN "hearingId" UUID,
  ADD COLUMN "summonsCodeHash" CHAR(64);

ALTER TABLE "Envelope" ADD CONSTRAINT "Envelope_hearingId_fkey" FOREIGN KEY ("hearingId") REFERENCES "Hearing"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Envelope" ADD CONSTRAINT "Envelope_summonsCodeHash_check" CHECK ("summonsCodeHash" IS NULL OR "summonsCodeHash" ~ '^[0-9a-f]{64}$');
CREATE UNIQUE INDEX "Envelope_summonsCodeHash_key" ON "Envelope"("summonsCodeHash");
CREATE INDEX "Envelope_hearingId_idx" ON "Envelope"("hearingId");

-- CreateTable
CREATE TABLE "ServiceChannelOrder" (
    "id" UUID NOT NULL,
    "caseFileId" UUID NOT NULL,
    "partyId" UUID NOT NULL,
    "channel" "EnvelopeChannel" NOT NULL,
    "documentId" UUID NOT NULL,
    "orderedByUserId" UUID NOT NULL,
    "orderedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "ServiceChannelOrder_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ServiceChannelOrder_channel_check" CHECK ("channel" <> 'BAILIFF')
);

CREATE INDEX "ServiceChannelOrder_caseFileId_idx" ON "ServiceChannelOrder"("caseFileId");
CREATE INDEX "ServiceChannelOrder_partyId_orderedAt_idx" ON "ServiceChannelOrder"("partyId", "orderedAt");

ALTER TABLE "ServiceChannelOrder" ADD CONSTRAINT "ServiceChannelOrder_caseFileId_fkey" FOREIGN KEY ("caseFileId") REFERENCES "CaseFile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ServiceChannelOrder" ADD CONSTRAINT "ServiceChannelOrder_partyId_fkey" FOREIGN KEY ("partyId") REFERENCES "CaseParty"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ServiceChannelOrder" ADD CONSTRAINT "ServiceChannelOrder_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
