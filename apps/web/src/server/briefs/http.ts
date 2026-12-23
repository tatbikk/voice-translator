import 'server-only';
import { z } from 'zod';
import { preparesDraftOf, SECURITY_POLICY } from '@mahkama/core';
import type { SessionContext } from '../auth/sessions';
import { clock } from '../clock';
import { fail, ok } from '../http/responses';
import { loadBriefDraft, type BriefDraftRow, type Outcome } from './drafts';

// What the routes of a brief's draft share: the draft the endpoint authorized (brief.draft.edit), read again for its
// handler, and the answer of an outcome.

export const DraftParams = z.strictObject({ draftId: z.uuid() });
/** The query of an upload, its fields checked by the handler, so that a field missing is a 422, not a 404. */
export const UploadParams = z.strictObject({
  draftId: z.uuid(),
  name: z.string().max(400).optional(),
  title: z.string().max(400).optional(),
  nature: z.string().max(40).optional(),
});
export const draftWrites = (session: SessionContext | null) => ({ key: `brief-drafts:session:${session?.session.id ?? 'none'}`, rule: SECURITY_POLICY.briefs.writesPerSession });

export async function withBriefDraft(draftId: string, session: SessionContext | null, fn: (draft: BriefDraftRow, session: SessionContext, now: Date) => Promise<Response>): Promise<Response> {
  const draft = await loadBriefDraft(draftId);
  // Its owner, or the assistant who prepares it for him (lot 4ي), as the core decided.
  if (!draft || !session?.subject || (draft.ownerUserId !== session.subject.userId && !preparesDraftOf(session.subject, draft))) return fail(404, 'NOT_FOUND');
  return fn(draft, session, clock.now());
}

export function answer<T>(outcome: Outcome<T>): Response {
  return outcome.ok ? ok(outcome.value) : fail(outcome.status, outcome.code);
}
