-- The review of decision 115 (docs/security/phase-2-rebaseline-review.md). Two
-- indexes, nothing else: no column changes, no enum gains a value, and the previous
-- version of the code, still running during the deployment, neither writes
-- "User"."nationalIdNumber" nor reads the second index.

-- SEC-115-01: the national identity number binds the litigant who files for himself
-- to his account (decision 115, lot 3), so one number binds one account. The column
-- was added by the previous migration of this release and holds no value yet where
-- the release has not run; several accounts without a number remain allowed.
CREATE UNIQUE INDEX "User_nationalIdNumber_key" ON "User"("nationalIdNumber");

-- F1: the worker's sweep orders the paid and signed drafts by whether their signature
-- already met a registration it could not make (filing.registration.failed), and records
-- such a failure once per signature and reason: both read the event by its signature.
CREATE INDEX "Event_registration_failed_signature_idx" ON "Event" ((details->>'signatureId')) WHERE action = 'filing.registration.failed';
