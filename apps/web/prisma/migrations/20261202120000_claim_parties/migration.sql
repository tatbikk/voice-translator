-- Independent review IR-25 (decision 92): the plaintiffs who make each claim,
-- as the case card names them, or every plaintiff of the card for a claim that
-- names none (the plaintiffs jointly). One row per plaintiff of a claim.
--
-- Expands only: a new table. "Claim"."partyId" stays, written as before when one
-- plaintiff makes the claim, so that the running version still reads it; it is
-- dropped in a later deployment, once no version reads it.

-- CreateTable
CREATE TABLE "ClaimParty" (
    "claimId" UUID NOT NULL,
    "partyId" UUID NOT NULL,

    CONSTRAINT "ClaimParty_pkey" PRIMARY KEY ("claimId","partyId")
);

-- CreateIndex
CREATE INDEX "ClaimParty_partyId_idx" ON "ClaimParty"("partyId");

-- AddForeignKey
ALTER TABLE "ClaimParty" ADD CONSTRAINT "ClaimParty_claimId_fkey" FOREIGN KEY ("claimId") REFERENCES "Claim"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClaimParty" ADD CONSTRAINT "ClaimParty_partyId_fkey" FOREIGN KEY ("partyId") REFERENCES "CaseParty"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
