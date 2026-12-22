// Every file fact an act of stations 1 to 4 requires is established by a
// declared act or derived by the snapshot from the file's data: a condition no
// act can make true would leave its act, and those after it, unreachable
// (review of the corrected table, R1), written before the fix. A fact a later lot
// establishes is named, so that the list shrinks as the lots are built and never
// grows unseen. «شهادة ورقية منتظرة» is derived from the envelopes since the lot
// «سجل الأعطال والشهادة الورقية» (RV-01).
import { describe, expect, it } from 'vitest';
import { AUTOMATIC_TRANSITIONS, PROCEDURE_ACTIONS, type CaseFact, type Condition, type EnvelopeCondition, type EnvelopeFact, type PartyCondition, type PartyFact } from '@mahkama/core';
import { DERIVED_CASE_FACTS } from '@/server/cases/snapshot';

const PENDING_LOT_5: readonly CaseFact[] = [];

function requiredFacts(conditions: readonly Condition[]): CaseFact[] {
  return conditions.flatMap((c) => ('fact' in c ? [c.fact] : 'anyOf' in c ? requiredFacts(c.anyOf) : []));
}

describe('the file facts the acts of stations 1 to 4 require', () => {
  it('are each established by a declared act or derived from the file', () => {
    const established = new Set<CaseFact>([...PROCEDURE_ACTIONS.flatMap((a) => a.sets), ...DERIVED_CASE_FACTS]);
    const early = [...PROCEDURE_ACTIONS.filter((a) => a.station <= 4), ...AUTOMATIC_TRANSITIONS.filter((t) => t.station <= 4)];
    const unreachable = [...new Set(early.flatMap((a) => requiredFacts(a.when)).filter((f) => !established.has(f)))].sort();
    expect(unreachable).toEqual([...PENDING_LOT_5].sort());
  });
});

// The same for the facts of a party and of an envelope (review of the fixes): a party fact is set by
// an act for the party its executor names, or read from the party's data (E_SERVICE_ACCEPTED, from
// the moment of the acceptance); an envelope fact by an act on the envelope.
const PARTY_PENDING: Readonly<Record<string, string>> = {
  // «الإشعار بتكملة الرسوم»: Phase 4
  PAYMENT_DUE: 'Phase 4',
};
const PARTY_FROM_DATA: readonly PartyFact[] = [
  'E_SERVICE_ACCEPTED',
  'SERVICE_PENDING',
  // Lot 4و: read from the envelopes of the latest measure and from its service established exhausted (art. 86; F4-16).
  'MEASURE_SERVICE_FAILED',
  'MEASURE_EXHAUSTED',
];

function partyFacts(condition: PartyCondition): PartyFact[] {
  return [...(condition.facts ?? []), ...(condition.anyOf ?? []).flatMap(partyFacts)];
}
function requiredPartyFacts(conditions: readonly Condition[]): PartyFact[] {
  return conditions.flatMap((c) =>
    'anyOf' in c ? requiredPartyFacts(c.anyOf)
    : 'anyParty' in c ? partyFacts(c.anyParty)
    : 'everyParty' in c ? partyFacts(c.everyParty)
    : 'clientParty' in c ? partyFacts(c.clientParty)
    : [],
  );
}
const requiredEnvelopeFacts = (conditions: readonly EnvelopeCondition[]): EnvelopeFact[] => conditions.flatMap((c) => ('envelopeFact' in c ? [c.envelopeFact] : []));

describe('the party and envelope facts the acts of stations 1 to 4 require', () => {
  const early = [...PROCEDURE_ACTIONS.filter((a) => a.station <= 4), ...AUTOMATIC_TRANSITIONS.filter((t) => t.station <= 4)];

  it('are each set by a declared act or read from the party\'s data, save those a later lot sets, named', () => {
    const established = new Set<PartyFact>([...PROCEDURE_ACTIONS.flatMap((a) => a.setsParty), ...AUTOMATIC_TRANSITIONS.flatMap((t) => t.setsParty), ...PARTY_FROM_DATA]);
    const unreachable = [...new Set(early.flatMap((a) => requiredPartyFacts(a.when)).filter((f) => !established.has(f)))].sort();
    expect(unreachable).toEqual(Object.keys(PARTY_PENDING).sort());
  });

  it('are, for an envelope, each set by a declared act on the envelope', () => {
    const established = new Set<EnvelopeFact>(PROCEDURE_ACTIONS.flatMap((a) => a.setsEnvelope));
    const required = PROCEDURE_ACTIONS.filter((a) => a.station <= 4).flatMap((a) => requiredEnvelopeFacts(a.envelopeWhen));
    expect(required.filter((f) => !established.has(f))).toEqual([]);
    expect(required).toContain('ACCEPTED');
  });
});
