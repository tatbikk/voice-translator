import 'server-only';
import { SUMMARY_SCHEMA, checkSummaryOutput, parseSummaryEdit, sameSummary, type AuthorizationContext, type CaseSnapshot, type SummaryOutput, type UserSubject } from '@mahkama/core';
import { getDb } from '../db';
import type { EventActor } from '../events/append';
import { recordRefusal } from '../security/refusals';
import { runAiFunction, type AiRequestRefusal, type AiSourceRef, type LoadedSource } from './gate';
import type { InstructionsRef } from './locked-instructions';
import { closeProposal, keepProposal, proposalsOf, type ClosingRefusal, type Decision, type ProposalView } from './proposals';
import { summarySources, type SummarySource } from './sources';

// «المذكرة التركيبية» (Phase 8, lot 8ب; conception, lines 45 and 57; ت-026): the summary of the application and of the briefs a judge
// chooses in his file. It is his working tool: accepting it writes nothing in the file, and it does not stand for reading them.

const FUNCTION = 'SUMMARY';
export const SUMMARY_INSTRUCTIONS: InstructionsRef = { id: 'summary', version: 1 };
export const SUMMARY_TASK = {
  instructions: SUMMARY_INSTRUCTIONS,
  schema: SUMMARY_SCHEMA,
  check: (answer: string, sources: readonly Pick<LoadedSource, 'paragraphs'>[]): SummaryOutput | null => checkSummaryOutput(answer, sources.map((s) => s.paragraphs.map((p) => p.text))),
} as const;

export interface SummaryAsker {
  readonly subject: UserSubject;
  readonly actor: EventActor;
  readonly snapshot: CaseSnapshot;
  readonly clientIdHash: string;
  readonly sessionId: string;
}

export async function askSummary(asker: SummaryAsker, sources: readonly Pick<AiSourceRef, 'kind' | 'id'>[]): Promise<{ readonly ok: true; readonly proposalId: string } | { readonly ok: false; readonly reason: AiRequestRefusal }> {
  const { snapshot, subject } = asker;
  // Only the application and the briefs are summarised: any other document, though of the file, is none of this function's.
  const offered = await summarySources(snapshot.caseFileId);
  if (!sources.every((ref) => offered.some((s) => s.kind === ref.kind && s.id === ref.id))) {
    await recordRefusal({ step: 'AUTHZ', reason: 'OUTSIDE_FILE', target: `ai.function.${FUNCTION}`, clientIdHash: asker.clientIdHash, sessionId: asker.sessionId, actor: asker.actor });
    return { ok: false, reason: 'OUTSIDE_FILE' };
  }
  const answer = await runAiFunction({
    functionCode: FUNCTION,
    subject,
    actor: asker.actor,
    clientIdHash: asker.clientIdHash,
    sessionId: asker.sessionId,
    caseFileId: snapshot.caseFileId,
    sources: sources.map(({ kind, id }) => ({ kind, id })),
    ...SUMMARY_TASK,
  });
  if (!answer.ok) return answer;
  return { ok: true, proposalId: await keepProposal(FUNCTION, { userId: subject.userId, caseFileId: snapshot.caseFileId }, answer) };
}

const EDITS = {
  parse: parseSummaryEdit,
  same: (original: unknown, edited: unknown) => sameSummary(original as SummaryOutput, edited as SummaryOutput),
};

export function closeSummary(asker: Omit<SummaryAsker, 'clientIdHash' | 'sessionId'> & { readonly context: AuthorizationContext }, proposalId: string, decision: Decision): Promise<ClosingRefusal | null> {
  return closeProposal({ id: proposalId, functionCode: FUNCTION }, asker, decision, EDITS);
}

export interface SummaryProposal extends Omit<ProposalView, 'output'> {
  readonly output: SummaryOutput | null;
}
export interface SynthesisView {
  readonly active: boolean;
  readonly inDeliberation: boolean;
  readonly sources: readonly SummarySource[];
  readonly proposals: readonly SummaryProposal[];
}

/** What the page shows the rapporteur, whose right to it the guard of the page decided. */
export async function synthesisView(subject: UserSubject, snapshot: CaseSnapshot, context: AuthorizationContext): Promise<SynthesisView> {
  const [active, sources, proposals] = await Promise.all([
    getDb().aiActivation.count({ where: { functionCode: FUNCTION, courtId: snapshot.courtId, disabledAt: null } }),
    summarySources(snapshot.caseFileId),
    proposalsOf(subject, snapshot, FUNCTION, context),
  ]);
  return {
    active: active > 0,
    inDeliberation: snapshot.status === 'IN_DELIBERATION',
    sources,
    proposals: proposals.map((p) => ({ ...p, output: p.output as SummaryOutput | null })),
  };
}
