import { authorize } from '../authorize';
import type { AuthorizationContext, Resource, Subject } from '../subject';
import type { AiFunctionDefinition } from './functions';

// The decision of a request to a model (Phase 8, lot 8أ; conception, lines 27 and 33): the function active in the court of the
// file, the subject's right to it on that file, then the isolation of the file. The right to each document sent is asked of the
// same function that shows documents (authorize, case.document.read). The daily caps and the technical log come after it.

export type AiUseRefusal =
  | 'NOT_FOUND'
  | 'FUNCTION_NOT_ACTIVE'
  | 'FORBIDDEN'
  /** a passage that is no document of the file asked about */
  | 'OUTSIDE_FILE'
  /** a document of the file its reader may not open */
  | 'PASSAGE_NOT_READABLE';

export interface AiUseInput {
  readonly fn: AiFunctionDefinition;
  /** whether the function is active now in the court of the file */
  readonly active: boolean;
  readonly subject: Subject;
  readonly resource: Resource | undefined;
  /** the document each passage comes from, as the server loaded it */
  readonly passages: readonly Resource[];
  readonly context: AuthorizationContext;
}

export function decideAiUse(input: AiUseInput): { readonly allowed: true } | { readonly allowed: false; readonly reason: AiUseRefusal } {
  const refuse = (reason: AiUseRefusal) => ({ allowed: false as const, reason });
  const { fn, subject, resource, context } = input;
  if (fn.action === null) return refuse('FUNCTION_NOT_ACTIVE');
  const right = authorize(subject, fn.action, resource, context);
  // A file its subject may not know is «not found» whatever its court activated: the answer tells nothing of it.
  if (!right.allowed && right.reason === 'NOT_FOUND') return refuse('NOT_FOUND');
  if (!input.active) return refuse('FUNCTION_NOT_ACTIVE');
  if (!right.allowed) return refuse('FORBIDDEN');
  if (resource?.kind !== 'case') return refuse('NOT_FOUND');
  for (const passage of input.passages) {
    if (passage.kind !== 'case-document' || passage.snapshot.caseFileId !== resource.snapshot.caseFileId) return refuse('OUTSIDE_FILE');
  }
  for (const passage of input.passages) {
    if (!authorize(subject, 'case.document.read', passage, context).allowed) return refuse('PASSAGE_NOT_READABLE');
  }
  return { allowed: true };
}
