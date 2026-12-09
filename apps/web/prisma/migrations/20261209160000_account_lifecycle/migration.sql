-- Phase 3, شطر 5ب: the account's lifecycle (docs/phases/phase-3.md; decision 130). The reason of a disabling and
-- of a withdrawal of capacity, as a code of the core's closed list, and a lawyer's standing on his bar's roll.
--
-- And the demo accounts open to those acts in the demo environment (review of شطر 5ب, F3-R-07): none by default.
--
-- Expands only: two nullable columns, a type and three columns with a default. The running version (before this
-- شطر) reads none of them; every existing role assignment is a practising one, as the running version treats it.

ALTER TABLE "User" ADD COLUMN "disabledReason" TEXT;
ALTER TABLE "User" ADD COLUMN "lifecycleDemo" BOOLEAN NOT NULL DEFAULT false;

CREATE TYPE "BarStanding" AS ENUM ('PRACTISING', 'SUSPENDED', 'STRUCK_OFF');

ALTER TABLE "RoleAssignment"
  ADD COLUMN "revokedReason" TEXT,
  ADD COLUMN "barStanding" "BarStanding" NOT NULL DEFAULT 'PRACTISING',
  ADD COLUMN "barStandingSince" TIMESTAMPTZ(3);
