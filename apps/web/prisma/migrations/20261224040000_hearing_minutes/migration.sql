-- Phase 5, lot 5ج (docs/phases/phase-5.md; decision 164; arts. 8, 91, 112 and 189 to 191; س143; IR-28):
--   - SignatureCircle and Signature: a circle opens on the hash of its document, with its signers named; each signature is that of the
--     signer whose turn it is, in his role, on that hash, while the circle is open; a circle is completed or voided once, and says when
--     or why. What the code did alone, the database now keeps, whoever writes.
--   - HearingMinutes: the minutes of a file in a hearing (position 0) and each annex that corrects them (1, 2...): written by the clerk of the
--     composition, unchanged under his signature, closed for good by the president's.
--   - HearingMinutesReturn: the minutes given back to their clerk before that, with what the president remarked; written once.
--   - HearingRegister and HearingRegisterSignature: «سجل الجلسة», made once from the decisions of a hearing closed, every minutes of it
--     signed; signed by its clerk, then its president. No document of a file: its signatures are its own.
--
-- Expands only: the running version writes none of the new tables, and nothing the new guards refuse.

ALTER TABLE "Signature" ADD CONSTRAINT "Signature_signerUserId_fkey" FOREIGN KEY ("signerUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Signature" ADD CONSTRAINT "Signature_signerRoleAssignmentId_fkey" FOREIGN KEY ("signerRoleAssignmentId") REFERENCES "RoleAssignment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE FUNCTION signature_circle_opening_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."status" <> 'OPEN' OR NEW."completedAt" IS NOT NULL OR NEW."voidReason" IS NOT NULL THEN
    RAISE EXCEPTION 'SignatureCircle_guard: circle % is not opened open', NEW."id" USING ERRCODE = 'check_violation';
  END IF;
  IF jsonb_typeof(NEW."signers") <> 'array' OR jsonb_array_length(NEW."signers") = 0
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(NEW."signers") s WHERE jsonb_typeof(s) <> 'object' OR s->>'userId' IS NULL OR s->>'roleAssignmentId' IS NULL OR s->>'role' IS NULL) THEN
    RAISE EXCEPTION 'SignatureCircle_guard: circle % names no signer', NEW."id" USING ERRCODE = 'check_violation';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM "Document" d WHERE d.id = NEW."documentId" AND d."sha256" = NEW."documentSha256") THEN
    RAISE EXCEPTION 'SignatureCircle_guard: circle % is not on the hash of its document', NEW."id" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "SignatureCircle_opening_guard" BEFORE INSERT ON "SignatureCircle" FOR EACH ROW EXECUTE FUNCTION signature_circle_opening_guard();

CREATE FUNCTION signature_circle_closing_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."id" <> OLD."id" OR (NEW."status" = OLD."status" AND (NEW."completedAt", NEW."voidReason") IS DISTINCT FROM (OLD."completedAt", OLD."voidReason"))
     OR (NEW."status" <> OLD."status" AND ((NEW."status" = 'COMPLETED') <> (NEW."completedAt" IS NOT NULL) OR (NEW."status" = 'VOIDED') <> (NEW."voidReason" IS NOT NULL))) THEN
    RAISE EXCEPTION 'SignatureCircle_guard: circle % is closed once, and says when or why', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "SignatureCircle_closing_guard" BEFORE UPDATE ON "SignatureCircle" FOR EACH ROW EXECUTE FUNCTION signature_circle_closing_guard();

CREATE FUNCTION signature_turn_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  circle RECORD;
  signer JSONB;
BEGIN
  SELECT c."status", c."signers", c."documentSha256", (SELECT count(*) FROM "Signature" s WHERE s."circleId" = c.id) AS signed INTO circle FROM "SignatureCircle" c WHERE c.id = NEW."circleId";
  signer := circle."signers"->NEW."position";
  IF circle."status" IS DISTINCT FROM 'OPEN' OR NEW."position" <> circle.signed OR signer IS NULL
     OR signer->>'userId' IS DISTINCT FROM NEW."signerUserId"::text OR signer->>'roleAssignmentId' IS DISTINCT FROM NEW."signerRoleAssignmentId"::text OR signer->>'role' IS DISTINCT FROM NEW."signerRole"
     OR NEW."documentSha256" IS DISTINCT FROM circle."documentSha256"
     OR NOT EXISTS (SELECT 1 FROM "RoleAssignment" r WHERE r.id = NEW."signerRoleAssignmentId" AND r."userId" = NEW."signerUserId" AND r."role"::text = NEW."signerRole") THEN
    RAISE EXCEPTION 'Signature_guard: circle % awaits another signature, or none', NEW."circleId" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "Signature_turn_guard" BEFORE INSERT ON "Signature" FOR EACH ROW EXECUTE FUNCTION signature_turn_guard();

CREATE TABLE "HearingMinutes" (
    "id" UUID NOT NULL,
    "caseFileId" UUID NOT NULL,
    "listingId" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "version" INTEGER NOT NULL,
    "proceedings" TEXT NOT NULL DEFAULT '',
    "submissions" TEXT NOT NULL DEFAULT '',
    "declarations" JSONB NOT NULL DEFAULT '[]',
    "correction" TEXT,
    "writtenByUserId" UUID NOT NULL,
    "writtenAt" TIMESTAMPTZ(3) NOT NULL,
    "documentId" UUID,
    "circleId" UUID,
    "submittedAt" TIMESTAMPTZ(3),
    "signedAt" TIMESTAMPTZ(3),

    CONSTRAINT "HearingMinutes_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "HearingMinutes_text_check" CHECK (
      char_length("proceedings") <= 20000 AND char_length("submissions") <= 20000 AND jsonb_typeof("declarations") = 'array'
      AND (("position" = 0 AND "correction" IS NULL) OR ("position" > 0 AND "correction" IS NOT NULL AND char_length(btrim("correction")) BETWEEN 1 AND 4000 AND "proceedings" = '' AND "submissions" = '' AND "declarations" = '[]'::jsonb))
    ),
    CONSTRAINT "HearingMinutes_stage_check" CHECK (
      ("documentId" IS NULL) = ("circleId" IS NULL) AND ("documentId" IS NULL) = ("submittedAt" IS NULL) AND ("signedAt" IS NULL OR "documentId" IS NOT NULL)
    )
);
CREATE UNIQUE INDEX "HearingMinutes_listingId_position_key" ON "HearingMinutes"("listingId", "position");
CREATE UNIQUE INDEX "HearingMinutes_documentId_key" ON "HearingMinutes"("documentId");
CREATE UNIQUE INDEX "HearingMinutes_circleId_key" ON "HearingMinutes"("circleId");
CREATE INDEX "HearingMinutes_caseFileId_idx" ON "HearingMinutes"("caseFileId");
ALTER TABLE "HearingMinutes" ADD CONSTRAINT "HearingMinutes_caseFileId_fkey" FOREIGN KEY ("caseFileId") REFERENCES "CaseFile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "HearingMinutes" ADD CONSTRAINT "HearingMinutes_listingId_fkey" FOREIGN KEY ("listingId") REFERENCES "HearingListing"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "HearingMinutes" ADD CONSTRAINT "HearingMinutes_writtenByUserId_fkey" FOREIGN KEY ("writtenByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "HearingMinutes" ADD CONSTRAINT "HearingMinutes_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "HearingMinutes" ADD CONSTRAINT "HearingMinutes_circleId_fkey" FOREIGN KEY ("circleId") REFERENCES "SignatureCircle"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- The clerk of the last composition of a listing's hearing: he who writes its minutes.
CREATE FUNCTION listing_clerk(listing_id UUID) RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT c."clerkUserId" FROM "HearingListing" l JOIN "HearingComposition" c ON c."hearingId" = l."hearingId" WHERE l.id = listing_id ORDER BY c."version" DESC LIMIT 1;
$$;

CREATE FUNCTION hearing_minutes_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'HearingMinutes_guard: minutes % are never deleted', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."documentId" IS NOT NULL OR NEW."signedAt" IS NOT NULL OR NOT EXISTS (
      SELECT 1 FROM "HearingListing" l JOIN "Hearing" h ON h.id = l."hearingId"
       WHERE l.id = NEW."listingId" AND l."caseFileId" = NEW."caseFileId" AND h."openedAt" IS NOT NULL
         AND (l."outcome" IS NULL OR l."outcome" NOT IN ('MOVED', 'REMOVED'))
         AND EXISTS (SELECT 1 FROM "HearingAttendance" a WHERE a."listingId" = l.id)) THEN
      RAISE EXCEPTION 'HearingMinutes_guard: no minutes are written on listing % so', NEW."listingId" USING ERRCODE = 'check_violation';
    END IF;
    -- An annex follows minutes closed, and every annex before it.
    IF NEW."position" <> (SELECT count(*) FROM "HearingMinutes" m WHERE m."listingId" = NEW."listingId")
       OR EXISTS (SELECT 1 FROM "HearingMinutes" m WHERE m."listingId" = NEW."listingId" AND m."signedAt" IS NULL) THEN
      RAISE EXCEPTION 'HearingMinutes_guard: annex % of listing % is out of turn', NEW."position", NEW."listingId" USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF OLD."signedAt" IS NOT NULL OR (NEW."id", NEW."caseFileId", NEW."listingId", NEW."position") IS DISTINCT FROM (OLD."id", OLD."caseFileId", OLD."listingId", OLD."position") THEN
      RAISE EXCEPTION 'HearingMinutes_guard: minutes % signed by both never change', OLD."id" USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."documentId" IS NOT NULL AND (NEW."version", NEW."proceedings", NEW."submissions", NEW."declarations", NEW."correction", NEW."writtenByUserId", NEW."writtenAt")
       IS DISTINCT FROM (OLD."version", OLD."proceedings", OLD."submissions", OLD."declarations", OLD."correction", OLD."writtenByUserId", OLD."writtenAt") THEN
      RAISE EXCEPTION 'HearingMinutes_guard: minutes % do not change under a signature', OLD."id" USING ERRCODE = 'check_violation';
    END IF;
    IF (NEW."documentId", NEW."circleId", NEW."submittedAt") IS DISTINCT FROM (OLD."documentId", OLD."circleId", OLD."submittedAt") THEN
      IF OLD."documentId" IS NOT NULL THEN
        -- Given back: the circle voided, and the text the clerk's again.
        IF NEW."documentId" IS NOT NULL OR NOT EXISTS (SELECT 1 FROM "SignatureCircle" c WHERE c.id = OLD."circleId" AND c."status" = 'VOIDED')
           OR NOT EXISTS (SELECT 1 FROM "HearingMinutesReturn" r WHERE r."minutesId" = OLD."id" AND r."documentId" = OLD."documentId") THEN
          RAISE EXCEPTION 'HearingMinutes_guard: minutes % wait for their president', OLD."id" USING ERRCODE = 'check_violation';
        END IF;
      -- Signed by the clerk: of a file decided on, on a document of the file, by the two who sat, he first.
      ELSIF NOT EXISTS (
        SELECT 1 FROM "SignatureCircle" c JOIN "Document" d ON d.id = c."documentId" AND d."caseFileId" = NEW."caseFileId"
          JOIN "HearingDecision" x ON x."listingId" = NEW."listingId" JOIN "HearingComposition" k ON k.id = x."compositionId"
         WHERE c.id = NEW."circleId" AND c."documentId" = NEW."documentId" AND c."status" = 'OPEN' AND c."purpose" = 'HEARING_MINUTES' AND jsonb_array_length(c."signers") = 2
           AND c."signers"->0->>'userId' = k."clerkUserId"::text AND c."signers"->1->>'userId' = k."presidentUserId"::text
           AND (SELECT count(*) FROM "Signature" s WHERE s."circleId" = c.id) = 1) THEN
        RAISE EXCEPTION 'HearingMinutes_guard: minutes % are not signed so', OLD."id" USING ERRCODE = 'check_violation';
      END IF;
    END IF;
    IF NEW."signedAt" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "SignatureCircle" c WHERE c.id = OLD."circleId" AND c.id = NEW."circleId" AND c."status" = 'COMPLETED') THEN
      RAISE EXCEPTION 'HearingMinutes_guard: minutes % are not signed by both', OLD."id" USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."documentId" IS NULL AND NEW."writtenByUserId" IS DISTINCT FROM listing_clerk(NEW."listingId") AND (TG_OP = 'INSERT' OR NEW."version" <> OLD."version") THEN
    RAISE EXCEPTION 'HearingMinutes_guard: the minutes of listing % are its clerk''s', NEW."listingId" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TABLE "HearingMinutesReturn" (
    "id" UUID NOT NULL,
    "minutesId" UUID NOT NULL,
    "documentId" UUID NOT NULL,
    "reason" TEXT NOT NULL,
    "returnedByUserId" UUID NOT NULL,
    "returnedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "HearingMinutesReturn_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "HearingMinutesReturn_reason_check" CHECK (char_length(btrim("reason")) BETWEEN 1 AND 4000)
);
CREATE UNIQUE INDEX "HearingMinutesReturn_documentId_key" ON "HearingMinutesReturn"("documentId");
CREATE INDEX "HearingMinutesReturn_minutesId_idx" ON "HearingMinutesReturn"("minutesId");
ALTER TABLE "HearingMinutesReturn" ADD CONSTRAINT "HearingMinutesReturn_minutesId_fkey" FOREIGN KEY ("minutesId") REFERENCES "HearingMinutes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "HearingMinutesReturn" ADD CONSTRAINT "HearingMinutesReturn_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "HearingMinutesReturn" ADD CONSTRAINT "HearingMinutesReturn_returnedByUserId_fkey" FOREIGN KEY ("returnedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE TRIGGER "HearingMinutes_guard" BEFORE INSERT OR UPDATE OR DELETE ON "HearingMinutes" FOR EACH ROW EXECUTE FUNCTION hearing_minutes_guard();

CREATE FUNCTION hearing_minutes_return_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'HearingMinutesReturn_guard: return % never changes', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  -- By the president whose signature the text waits for.
  IF NOT EXISTS (SELECT 1 FROM "HearingMinutes" m JOIN "SignatureCircle" c ON c.id = m."circleId"
                  WHERE m.id = NEW."minutesId" AND m."documentId" = NEW."documentId" AND m."signedAt" IS NULL AND c."signers"->1->>'userId' = NEW."returnedByUserId"::text) THEN
    RAISE EXCEPTION 'HearingMinutesReturn_guard: minutes % are not given back so', NEW."minutesId" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "HearingMinutesReturn_guard" BEFORE INSERT OR UPDATE OR DELETE ON "HearingMinutesReturn" FOR EACH ROW EXECUTE FUNCTION hearing_minutes_return_guard();

CREATE TABLE "HearingRegister" (
    "id" UUID NOT NULL,
    "hearingId" UUID NOT NULL,
    "content" TEXT NOT NULL,
    "sha256" CHAR(64) NOT NULL,
    "recordedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "HearingRegister_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "HearingRegister_hash_check" CHECK ("sha256" = encode(sha256(convert_to("content", 'UTF8')), 'hex'))
);
CREATE UNIQUE INDEX "HearingRegister_hearingId_key" ON "HearingRegister"("hearingId");
ALTER TABLE "HearingRegister" ADD CONSTRAINT "HearingRegister_hearingId_fkey" FOREIGN KEY ("hearingId") REFERENCES "Hearing"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE FUNCTION hearing_register_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'HearingRegister_guard: register % never changes', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  -- Of a hearing opened and closed, the minutes of every file decided on in it signed by both.
  IF NOT EXISTS (SELECT 1 FROM "Hearing" h WHERE h.id = NEW."hearingId" AND h."openedAt" IS NOT NULL AND h."heldAt" IS NOT NULL)
     OR EXISTS (SELECT 1 FROM "HearingListing" l JOIN "HearingDecision" d ON d."listingId" = l.id WHERE l."hearingId" = NEW."hearingId"
                   AND NOT EXISTS (SELECT 1 FROM "HearingMinutes" m WHERE m."listingId" = l.id AND m."position" = 0 AND m."signedAt" IS NOT NULL)) THEN
    RAISE EXCEPTION 'HearingRegister_guard: hearing % has no register yet', NEW."hearingId" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "HearingRegister_guard" BEFORE INSERT OR UPDATE OR DELETE ON "HearingRegister" FOR EACH ROW EXECUTE FUNCTION hearing_register_guard();

CREATE TABLE "HearingRegisterSignature" (
    "id" UUID NOT NULL,
    "registerId" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "signerUserId" UUID NOT NULL,
    "signerRoleAssignmentId" UUID NOT NULL,
    "signerRole" TEXT NOT NULL,
    "documentSha256" CHAR(64) NOT NULL,
    "signedAt" TIMESTAMPTZ(3) NOT NULL,
    "provider" TEXT NOT NULL,
    "providerRef" TEXT NOT NULL,

    CONSTRAINT "HearingRegisterSignature_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "HearingRegisterSignature_registerId_position_key" ON "HearingRegisterSignature"("registerId", "position");
ALTER TABLE "HearingRegisterSignature" ADD CONSTRAINT "HearingRegisterSignature_registerId_fkey" FOREIGN KEY ("registerId") REFERENCES "HearingRegister"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "HearingRegisterSignature" ADD CONSTRAINT "HearingRegisterSignature_signerUserId_fkey" FOREIGN KEY ("signerUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "HearingRegisterSignature" ADD CONSTRAINT "HearingRegisterSignature_signerRoleAssignmentId_fkey" FOREIGN KEY ("signerRoleAssignmentId") REFERENCES "RoleAssignment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE FUNCTION hearing_register_signature_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'HearingRegisterSignature_guard: signature % never changes', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  -- The clerk of the last composition of the hearing, then its president, on the hash of the register.
  IF NEW."position" <> (SELECT count(*) FROM "HearingRegisterSignature" s WHERE s."registerId" = NEW."registerId")
     OR NOT EXISTS (
       SELECT 1 FROM "HearingRegister" r JOIN "HearingComposition" c ON c."hearingId" = r."hearingId" JOIN "RoleAssignment" a ON a.id = NEW."signerRoleAssignmentId"
        WHERE r.id = NEW."registerId" AND r."sha256" = NEW."documentSha256" AND a."userId" = NEW."signerUserId" AND a."role"::text = NEW."signerRole"
          AND c."version" = (SELECT max(x."version") FROM "HearingComposition" x WHERE x."hearingId" = r."hearingId")
          AND ((NEW."position" = 0 AND c."clerkUserId" = NEW."signerUserId" AND NEW."signerRole" = 'CLERK_HEARING')
            OR (NEW."position" = 1 AND c."presidentUserId" = NEW."signerUserId" AND NEW."signerRole" IN ('PANEL_PRESIDENT', 'JUDGE_IN_CHARGE')))) THEN
    RAISE EXCEPTION 'HearingRegisterSignature_guard: register % awaits another signature, or none', NEW."registerId" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "HearingRegisterSignature_guard" BEFORE INSERT OR UPDATE OR DELETE ON "HearingRegisterSignature" FOR EACH ROW EXECUTE FUNCTION hearing_register_signature_guard();
