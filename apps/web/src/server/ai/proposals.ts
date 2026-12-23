import 'server-only';
import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto';
import { aiSourcesRefusal, type AiFunctionCode, type AiSource, type AuthorizationContext, type CaseSnapshot, type UserSubject } from '@mahkama/core';
import { clock } from '../clock';
import { getDb } from '../db';
import { appendEvent, eventTransaction, type EventActor } from '../events/append';
import { masterKey } from '../keys';
import { errorFields, log } from '../log';
import { sourcesHashOf, type AiAnswer, type AiSourceRef, type LoadedSource } from './gate';
import { describeSources, readSources } from './sources';

// The proposals of the layer (Phase 8, lot 8ب; conception, lines 23 and 35; decision 303; س300, س310): what a function answered on a
// file, kept for whoever asked and shown to nobody else. It is no document of the file: no other module reads this table. The words
// are encrypted with AES-256-GCM for that proposal, that file, that asker and that writing (the additional data): a row read from the
// database says nothing, and one moved to another judge or file does not open. It is tied by its hash to the paragraphs it was built
// on, and closed once: accepted, edited or rejected. The event of its end names neither the file nor how it ended.

const KEY_VERSION = 1;
const IV_BYTES = 12;
const TAG_BYTES = 16;

interface Identity {
  readonly id: string;
  readonly caseFileId: string;
  readonly userId: string;
}
type Writing = 'output' | 'edited';
const boundTo = (p: Identity, writing: Writing) => Buffer.from(`${p.id}|${p.caseFileId}|${p.userId}|${writing}`, 'utf8');
const key = (): Buffer => masterKey('ai-proposals-v1');

function seal(p: Identity, writing: Writing, value: unknown) {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key(), iv, { authTagLength: TAG_BYTES });
  cipher.setAAD(boundTo(p, writing));
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
  return { ciphertext, iv, tag: cipher.getAuthTag() };
}

/** What was sealed, or null when it does not open: another key, or a row this module did not write. */
function open(p: Identity, writing: Writing, sealed: { ciphertext: Uint8Array; iv: Uint8Array; tag: Uint8Array; keyVersion: number }): unknown {
  try {
    if (sealed.keyVersion !== KEY_VERSION || sealed.iv.length !== IV_BYTES || sealed.tag.length !== TAG_BYTES) throw new Error('malformed proposal');
    const decipher = createDecipheriv('aes-256-gcm', key(), sealed.iv, { authTagLength: TAG_BYTES });
    decipher.setAAD(boundTo(p, writing));
    decipher.setAuthTag(sealed.tag);
    return JSON.parse(Buffer.concat([decipher.update(sealed.ciphertext), decipher.final()]).toString('utf8')) as unknown;
  } catch (error) {
    log.error('a proposal does not open', { proposalId: p.id, ...errorFields(error) });
    return null;
  }
}

/** Keeps what a function answered; returns its identifier. The request itself is in the technical log, and in no event. */
export async function keepProposal(functionCode: AiFunctionCode, asker: { readonly userId: string; readonly caseFileId: string }, answer: Extract<AiAnswer<unknown>, { ok: true }>): Promise<string> {
  const identity = { id: randomUUID(), caseFileId: asker.caseFileId, userId: asker.userId };
  await getDb().aiProposal.create({
    data: {
      ...identity,
      functionCode,
      courtId: answer.courtId,
      createdAt: clock.now(),
      provider: answer.provider,
      model: answer.model,
      instructionsVersion: answer.instructionsVersion,
      sources: answer.sources.map((s) => ({ kind: s.kind, id: s.id, paragraphs: s.paragraphs.map((p) => p.number) })),
      sourcesHash: answer.sourcesHash,
      ...seal(identity, 'output', answer.output),
      keyVersion: KEY_VERSION,
    },
  });
  return identity.id;
}

function refsOf(value: unknown): AiSourceRef[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry: unknown): AiSourceRef[] => {
    const { kind, id, paragraphs } = (typeof entry === 'object' && entry !== null ? entry : {}) as Record<string, unknown>;
    if ((kind !== 'document' && kind !== 'brief') || typeof id !== 'string' || !Array.isArray(paragraphs)) return [];
    return [{ kind, id, paragraphs: paragraphs.filter((n): n is number => typeof n === 'number') }];
  });
}

/** What a proposal was built on, as it stands now: null when its reader may no longer read it all; `changed` when it is not the same. */
async function standing(subject: UserSubject, snapshot: CaseSnapshot, context: AuthorizationContext, row: { sources: unknown; sourcesHash: string }): Promise<{ readonly sources: readonly LoadedSource[]; readonly changed: boolean } | null> {
  const refs = refsOf(row.sources);
  const described = await describeSources(snapshot, refs);
  const known = described.filter((s): s is AiSource => s !== null);
  if (refs.length === 0 || known.length !== refs.length || aiSourcesRefusal(subject, snapshot, known, context) !== null) return null;
  const sources = await readSources(snapshot.caseFileId, refs);
  return sources && { sources, changed: sourcesHashOf(sources) !== row.sourcesHash };
}

export interface ProposalView {
  readonly id: string;
  readonly status: string;
  readonly createdAt: Date;
  readonly closedAt: Date | null;
  readonly provider: string;
  readonly model: string;
  /** what its asker keeps of it: his own words when he edited it; null when it cannot be shown */
  readonly output: unknown;
  /** empty when it cannot be shown */
  readonly sources: readonly LoadedSource[];
  /** a document it was built on is not the same any more: it is accepted no longer */
  readonly changed: boolean;
}

const SHOWN = 20;

/** The subject's own proposals of a function on the file, the latest first; whoever calls has decided his right to the function. */
export async function proposalsOf(subject: UserSubject, snapshot: CaseSnapshot, functionCode: AiFunctionCode, context: AuthorizationContext): Promise<readonly ProposalView[]> {
  const rows = await getDb().aiProposal.findMany({ where: { caseFileId: snapshot.caseFileId, userId: subject.userId, functionCode, status: { not: 'REJECTED' } }, orderBy: { createdAt: 'desc' }, take: SHOWN });
  return Promise.all(
    rows.map(async (row): Promise<ProposalView> => {
      const now = await standing(subject, snapshot, context, row);
      const { editedCiphertext, editedIv, editedTag } = row;
      const output =
        now === null ? null : editedCiphertext && editedIv && editedTag ? open(row, 'edited', { ciphertext: editedCiphertext, iv: editedIv, tag: editedTag, keyVersion: row.keyVersion }) : open(row, 'output', row);
      return {
        id: row.id,
        status: row.status,
        createdAt: row.createdAt,
        closedAt: row.closedAt,
        provider: row.provider,
        model: row.model,
        output,
        sources: now === null || output === null ? [] : now.sources,
        changed: now?.changed ?? true,
      };
    }),
  );
}

export type ClosingRefusal = 'NOT_FOUND' | 'CLOSED' | 'SOURCE_CHANGED' | 'INVALID_INPUT';
export type Decision = { readonly decision: 'ACCEPT' | 'REJECT' } | { readonly decision: 'EDIT'; readonly output: unknown };
/** How a function reads what its asker wrote in place of its answer. */
export interface EditRules {
  /** the words within the template and the paragraphs sent, or null */
  readonly parse: (value: unknown, paragraphCounts: readonly number[]) => unknown;
  readonly same: (original: unknown, edited: unknown) => boolean;
}

/** Closes the subject's own proposal, once. Accepting or editing one built on documents that changed is refused; rejecting it is not. */
export async function closeProposal(
  proposal: { readonly id: string; readonly functionCode: AiFunctionCode },
  asker: { readonly subject: UserSubject; readonly actor: EventActor; readonly snapshot: CaseSnapshot; readonly context: AuthorizationContext },
  input: Decision,
  rules: EditRules,
): Promise<ClosingRefusal | null> {
  const { subject, actor, snapshot, context } = asker;
  const row = await getDb().aiProposal.findFirst({ where: { id: proposal.id, functionCode: proposal.functionCode, caseFileId: snapshot.caseFileId, userId: subject.userId } });
  if (!row) return 'NOT_FOUND';
  if (row.status !== 'PENDING') return 'CLOSED';
  let end: { status: string; editedCiphertext?: Buffer<ArrayBuffer>; editedIv?: Buffer<ArrayBuffer>; editedTag?: Buffer<ArrayBuffer> } = { status: 'REJECTED' };
  if (input.decision !== 'REJECT') {
    const now = await standing(subject, snapshot, context, row);
    const original = open(row, 'output', row);
    if (now === null || now.changed || original === null) return 'SOURCE_CHANGED';
    end = { status: 'ACCEPTED' };
    if (input.decision === 'EDIT') {
      const edited = rules.parse(input.output, now.sources.map((s) => s.paragraphs.length));
      if (edited === null) return 'INVALID_INPUT';
      if (!rules.same(original, edited)) {
        const sealed = seal(row, 'edited', edited);
        end = { status: 'EDITED', editedCiphertext: sealed.ciphertext, editedIv: sealed.iv, editedTag: sealed.tag };
      }
    }
  }
  return eventTransaction(async (tx) => {
    const closed = await tx.aiProposal.updateMany({ where: { id: row.id, status: 'PENDING' }, data: { ...end, closedAt: clock.now() } });
    if (closed.count === 0) return 'CLOSED';
    await appendEvent(tx, { action: 'ai.proposal.closed', details: { functionCode: proposal.functionCode, proposalId: row.id }, actor });
    return null;
  });
}
