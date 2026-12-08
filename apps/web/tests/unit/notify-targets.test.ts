// Who an act informs is resolved by the server only for the targets it knows how
// to resolve; an act informing anyone else is refused when the server loads,
// never sent to the lawyers by default (review of the corrected table of
// stations 3 and 4), written before the code.
import { describe, expect, it } from 'vitest';
import { NOTIFY_TARGETS, PROCEDURE_ACTIONS } from '@mahkama/core';
import { RESOLVED_NOTIFY_TARGETS, unresolvedNotifyTargets } from '@/server/cases/notify-targets';

describe('the recipients of an act', () => {
  it('resolves today the rapporteur, the president before him, and the lawyers of the parties', () => {
    expect([...RESOLVED_NOTIFY_TARGETS].sort()).toEqual(['COUNSEL', 'RAPPORTEUR', 'RAPPORTEUR_OR_PRESIDENT']);
  });

  it('finds nothing unresolved in the acts executed since Phase 2', () => {
    expect(unresolvedNotifyTargets(['case.registration.stamp', 'case.registration.reclassify', 'case.registration.note-to-judge', 'case.prosecution.conclusions', 'case.commissioner.opinion'])).toEqual([]);
  });

  it('names every target an act would inform and the server cannot resolve yet', () => {
    expect(unresolvedNotifyTargets(['case.rapporteur.confirm'])).toEqual([{ code: 'case.rapporteur.confirm', target: 'REGISTRY' }]);
    expect(unresolvedNotifyTargets(['case.rapporteur.change'])).toEqual([
      { code: 'case.rapporteur.change', target: 'FORMER_RAPPORTEUR' },
      { code: 'case.rapporteur.change', target: 'REGISTRY' },
    ]);
  });

  it('names too the targets of the automatic transitions that follow the acts', () => {
    expect(unresolvedNotifyTargets(['case.hearing.set'])).toEqual([{ code: 'auto.hearing.roll', target: 'PROSECUTION_OF_COURT' }]);
  });

  it('knows every target the table uses', () => {
    for (const a of PROCEDURE_ACTIONS) for (const target of a.notifies) expect(NOTIFY_TARGETS, `${a.code}: ${target}`).toContain(target);
  });
});
