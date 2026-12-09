-- Review of lot 4d (C-6): an envelope of «إنذار بتدارك البيانات» (purpose CURE_DEFECTS) keeps the
-- days the judge fixed, from which its service opens the limit (lots 5 and 6). The database now
-- refuses such an envelope without them, whatever path writes it.
--
-- Expands only: a check that the running version satisfies (it writes fixedDays with every
-- CURE_DEFECTS envelope, and the version before lot 4d writes none), with no legacy row to break.

ALTER TABLE "Envelope"
  ADD CONSTRAINT "Envelope_cure_defects_days_check" CHECK ("purpose" <> 'CURE_DEFECTS' OR "fixedDays" IS NOT NULL);
