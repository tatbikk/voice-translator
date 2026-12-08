// Every file fact an act of stations 1 to 4 requires is established by a
// declared act or derived by the snapshot from the file's data: a condition no
// act can make true would leave its act, and those after it, unreachable
// (review of the corrected table, R1), written before the fix. The one fact the
// dispatch's executor will establish when it is built (lot 5) is named, so that
// the list shrinks as the lots are built and never grows unseen.
import { describe, expect, it } from 'vitest';
import { AUTOMATIC_TRANSITIONS, PROCEDURE_ACTIONS, type CaseFact, type Condition } from '@mahkama/core';
import { DERIVED_CASE_FACTS } from '@/server/cases/snapshot';

const PENDING_LOT_5: readonly CaseFact[] = ['PAPER_CERTIFICATE_PENDING'];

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
