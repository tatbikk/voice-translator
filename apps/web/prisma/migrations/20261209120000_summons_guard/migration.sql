-- Review of lot 4و (docs/security/phase-3-lot4و-review.md), finding 5:
--   1. A summons envelope superseded never comes back: SUPERSEDED is terminal, for every role. The hash of a
--      summons code, once set, is never changed nor removed (memo row 18): the code it answers stays the
--      one printed in the summons.
--   2. The party of «الأمر بالتبليغ بطريقة أخرى» is a party of the order's own file: a composite foreign key
--      (partyId, caseFileId) to CaseParty (id, caseFileId), on a unique index the primary key already implies.
--
-- Expands only: a unique index, a foreign key, a function and a trigger. The running version supersedes only
-- an envelope still ready, never moves one superseded, never writes a code's hash but on creation, and orders
-- a channel only for a party of the file it read under the file's lock (server/cases/summons.ts); the key is
-- checked against the rows already there when it is added.

CREATE UNIQUE INDEX "CaseParty_id_caseFileId_key" ON "CaseParty"("id", "caseFileId");

ALTER TABLE "ServiceChannelOrder" ADD CONSTRAINT "ServiceChannelOrder_partyId_caseFileId_fkey"
  FOREIGN KEY ("partyId", "caseFileId") REFERENCES "CaseParty"("id", "caseFileId") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE FUNCTION envelope_summons_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."status"::text = 'SUPERSEDED' AND NEW."status" IS DISTINCT FROM OLD."status" THEN
    RAISE EXCEPTION 'Envelope_summons_guard: envelope % is superseded for good', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."summonsCodeHash" IS NOT NULL AND NEW."summonsCodeHash" IS DISTINCT FROM OLD."summonsCodeHash" THEN
    RAISE EXCEPTION 'Envelope_summons_guard: the summons code of envelope % is set once', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "Envelope_summons_guard"
  BEFORE UPDATE ON "Envelope"
  FOR EACH ROW EXECUTE FUNCTION envelope_summons_guard();
