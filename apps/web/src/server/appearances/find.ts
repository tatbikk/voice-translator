import 'server-only';
import { authorize, type AuthorizationContext, type CaseNumber, type UserSubject } from '@mahkama/core';
import { caseResource } from '../cases/resources';
import { getDb } from '../db';

// «البحث عن ملف» (conception row ت-101): by court and number, the lawyer opens a file his account already relates him to.
// The answer is the file's id only when the core lets him open it; for a file he may not open, and for a file that does not
// exist, it is the same null, so that the search tells nothing of what exists (decision 100). The appearance itself, for the
// file he does not know, is server/appearances/service.ts.
export async function openableFile(subject: UserSubject, context: AuthorizationContext & { readonly now: Date }, courtId: string, number: CaseNumber): Promise<string | null> {
  const file = await getDb().caseFile.findUnique({
    where: { courtId_number_code_year: { courtId, number: number.number, code: number.code, year: number.year } },
    select: { id: true },
  });
  if (!file) return null;
  const resource = await caseResource(file.id, context.now);
  return resource && authorize(subject, 'case.view', resource, context).allowed ? file.id : null;
}
