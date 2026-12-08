-- Decision 115, lot 3 (docs/phases/phase-2.md, «إعادة ضبط المرحلة على التصور»;
-- docs/security/phase-2-memo.md, rows 35 to 41 and 43 to 45): a natural person
-- without a lawyer files from his own account, for himself only, where a lawyer is
-- not mandatory. Two nullable columns and one check, nothing else: no column of an
-- existing table changes, no enum gains a value, and the previous version of the
-- code, still running during the deployment, never writes them (findings V-01).

-- The national identity number of the account, captured by the system administrator
-- when he creates a litigant's account: the server writes it, with the account's name,
-- into the plaintiff the litigant files as, never what the browser sends.
ALTER TABLE "User" ADD COLUMN "nationalIdNumber" TEXT;

-- The litigant's declaration of art. 627 accepting electronic service, made when he
-- signs: explicit in the request, never assumed, kept with the signature it goes with
-- (the signature's guard, which compares every other column, keeps it as recorded),
-- and carried to his plaintiff party when the file is registered.
ALTER TABLE "FilingSignature" ADD COLUMN "eServiceAcceptedAt" TIMESTAMPTZ(3);

-- Only a litigant filing for himself declares it at signing: a lawyer's signature carries none.
ALTER TABLE "FilingSignature" ADD CONSTRAINT "FilingSignature_eservice_check" CHECK ("eServiceAcceptedAt" IS NULL OR "signerRole" = 'LITIGANT');
