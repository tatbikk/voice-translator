import { authorize, briefVisible } from '../authorize';
import type { CaseSnapshot } from '../procedure/snapshot';
import type { AuthorizationContext, Resource, Subject, UserSubject } from '../subject';
import type { AiFunctionDefinition } from './functions';

// The decision of a request to a model (Phase 8, lots 8أ and 8ب; conception, lines 27 and 33): the function active in the court of
// the file, the subject's right to it on that file, then the isolation of the file. The right to each document or brief sent is
// asked of the functions that show them (authorize, case.document.read; briefVisible). The daily caps and the technical log come
// after it.

export type AiUseRefusal =
  | 'NOT_FOUND'
  | 'FUNCTION_NOT_ACTIVE'
  | 'FORBIDDEN'
  /** the space of the deliberation is another lot's (8ن): no function works while the file is in it */
  | 'IN_DELIBERATION'
  /** a source that is no document nor brief of the file asked about */
  | 'OUTSIDE_FILE'
  /** a document or a brief of the file its reader may not open */
  | 'PASSAGE_NOT_READABLE';

/** What a request reads of the file, as the server loaded it: a document, or a brief that was filed. */
export type AiSource = Resource | { readonly kind: 'case-brief'; readonly caseFileId: string; readonly id: string; readonly partyId: string; readonly servedAt: Date | null };

export interface AiUseInput {
  readonly fn: AiFunctionDefinition;
  /** whether the function is active now in the court of the file */
  readonly active: boolean;
  readonly subject: Subject;
  readonly resource: Resource | undefined;
  readonly sources: readonly AiSource[];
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
  if (resource?.kind !== 'case' || subject.kind !== 'user') return refuse('NOT_FOUND');
  const { snapshot } = resource;
  if (snapshot.status === 'IN_DELIBERATION') return refuse('IN_DELIBERATION');
  const refused = aiSourcesRefusal(subject, snapshot, input.sources, context);
  return refused === null ? { allowed: true } : refuse(refused);
}

/** Why a reader of the file may not be shown what was made of these sources, or null: asked of a request, and again of its proposal. */
export function aiSourcesRefusal(subject: UserSubject, snapshot: CaseSnapshot, sources: readonly AiSource[], context: AuthorizationContext): 'OUTSIDE_FILE' | 'PASSAGE_NOT_READABLE' | null {
  const fileOf = (source: AiSource): string | null => (source.kind === 'case-brief' ? source.caseFileId : source.kind === 'case-document' ? source.snapshot.caseFileId : null);
  if (sources.some((source) => fileOf(source) !== snapshot.caseFileId)) return 'OUTSIDE_FILE';
  const readable = (source: AiSource): boolean => (source.kind === 'case-brief' ? briefVisible(subject, snapshot, source) : authorize(subject, 'case.document.read', source, context).allowed);
  return sources.every(readable) ? null : 'PASSAGE_NOT_READABLE';
}
