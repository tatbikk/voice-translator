-- Phase 3, lot 4d: «إنذار بتدارك البيانات» (art. 77) leaves one envelope ready per addressee,
-- which keeps the days the judge fixed: the service of the envelope (lots 5 and 6) opens the limit
-- CURE_DEFECTS from them (rules/time-limits.json, startsFrom: service); the act opens none.
-- The bound is the database's guard on a whole number of days; the platform's own bound is in the
-- core (CURE_DEFECTS_DAYS, open question 78).
--
-- Expands only: a nullable column and its check. The running version neither reads nor writes it.

ALTER TABLE "Envelope" ADD COLUMN "fixedDays" INTEGER;

ALTER TABLE "Envelope"
  ADD CONSTRAINT "Envelope_fixedDays_check" CHECK ("fixedDays" IS NULL OR ("fixedDays" >= 1 AND "fixedDays" <= 365));
