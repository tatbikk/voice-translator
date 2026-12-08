-- Decision 114 (review of the conformance, L3): the case page's tab «الإشعارات»
-- reads the viewer's notifications of one file. An index on the user, the file
-- and the moment serves it without walking every notification of the user.
-- Adds an index only: the previous version of the code reads and writes as before.

-- CreateIndex
CREATE INDEX "Notification_userId_caseFileId_createdAt_idx" ON "Notification"("userId", "caseFileId", "createdAt");
