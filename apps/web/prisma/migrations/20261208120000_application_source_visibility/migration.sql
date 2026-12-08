-- Review V-01: the database itself keeps a Word original (APPLICATION_SOURCE) its
-- depositor's and the court's (decision 71).
--
-- The check is added NOT VALID: it holds for every row written or changed from now
-- on, and the rows already written are not read here. A Word original written at
-- the file's visibility by the version before the published one, in the window of
-- migration 20261126150100, is moved by the release step that follows this
-- migration (dist-server/release-repairs.mjs), each move with its event in one
-- transaction, which then validates the check. Moving it here would leave the moves
-- out of the event log.
--
-- Expands for the running version: it writes a Word original at
-- DEPOSITOR_AND_COURT already (server/filings/registration.ts), so no write of it
-- is refused.

ALTER TABLE "Document"
  ADD CONSTRAINT "Document_application_source_visibility_check"
    CHECK ("docType" <> 'APPLICATION_SOURCE' OR "visibility" = 'DEPOSITOR_AND_COURT') NOT VALID;
