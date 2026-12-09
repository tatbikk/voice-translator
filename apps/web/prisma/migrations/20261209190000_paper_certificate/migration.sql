-- Phase 3, lot «سجل الأعطال والشهادة الورقية», step 2 (docs/phases/phase-3.md; art. 85; RV-01). A delivery certificate
-- keeps the scan of the paper certificate it transcribes, when it was recorded, and whether the person refused to
-- state his identity (art. 85, fourth paragraph). A certificate is written once: never changed nor erased, for
-- every role, the running one included.
--
-- Expands only: nullable columns and a defaulted boolean. The running version writes no certificate.

ALTER TABLE "DeliveryCertificate"
  ADD COLUMN "documentId" UUID,
  ADD COLUMN "recordedAt" TIMESTAMPTZ(3),
  ADD COLUMN "identityRefused" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "DeliveryCertificate" ADD CONSTRAINT "DeliveryCertificate_documentId_fkey"
  FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE UNIQUE INDEX "DeliveryCertificate_documentId_key" ON "DeliveryCertificate"("documentId");

CREATE FUNCTION delivery_certificate_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'DeliveryCertificate_guard: certificate % is written once', OLD."id" USING ERRCODE = 'check_violation';
END;
$$;

CREATE TRIGGER "DeliveryCertificate_guard"
  BEFORE UPDATE OR DELETE ON "DeliveryCertificate"
  FOR EACH ROW EXECUTE FUNCTION delivery_certificate_guard();
