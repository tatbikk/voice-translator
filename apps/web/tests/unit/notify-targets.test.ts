// Who an act informs is resolved by the server only for the targets it knows how
// to resolve; an act informing anyone else is refused when the server loads,
// never sent to the lawyers by default (review of the corrected table of
// stations 3 and 4), written before the code.
import { describe, expect, it } from 'vitest';
import { NOTIFY_TARGETS, PROCEDURE_ACTIONS } from '@mahkama/core';
import { RESOLVED_NOTIFY_TARGETS, unresolvedNotifyTargets } from '@/server/cases/notify-targets';

describe('the recipients of an act', () => {
  it('resolves today the rapporteur, the president before him, the lawyers of the parties, the registry office, the former rapporteur (lot 3c), the prosecution of the court (lot 4هـ), the accounts of a deposit (lot 5د), the bailiff and who designated him (lot 6أ), and the expert the measure names (phase 4, lot 4هـ), the expert who reported, the cashiers and the president (lot 4و)', () => {
    expect([...RESOLVED_NOTIFY_TARGETS].sort()).toEqual([
      'APPOINTED_EXPERT',
      'CASHIER',
      'COUNSEL',
      'COURT_PRESIDENT',
      'DESIGNATED_BAILIFF',
      'DESIGNATOR',
      // lot 4ك: the office an order in the judge's own words names
      'EXECUTING_OFFICE',
      'FILING_EXPERT',
      'FORMER_RAPPORTEUR',
      'NOTIFICATION_OFFICE',
      // lot 4ز
      'PANEL_PRESIDENT',
      'PARTIES',
      'PROSECUTION_OF_COURT',
      'RAPPORTEUR',
      'RAPPORTEUR_OR_PRESIDENT',
      'REGISTRY',
      'SERVED_ACCOUNTS',
    ]);
  });

  it('finds nothing unresolved in the acts executed since Phase 2, nor in the three acts of station 3', () => {
    expect(unresolvedNotifyTargets(['case.registration.stamp', 'case.registration.note-to-judge', 'case.prosecution.conclusions', 'case.commissioner.opinion'])).toEqual([]);
    expect(unresolvedNotifyTargets(['case.rapporteur.confirm', 'case.rapporteur.assign-other', 'case.rapporteur.change'])).toEqual([]);
  });

  it('names every target an act would inform and the server cannot resolve yet, and only those: none since lot 6أ', () => {
    expect(unresolvedNotifyTargets(['case.bailiff.designate', 'envelope.accept', 'envelope.decline', 'case.envelopes.dispatch'])).toEqual([]);
    expect(unresolvedNotifyTargets(PROCEDURE_ACTIONS.map((a) => a.code))).toEqual([]);
  });

  it('names too the targets of the automatic transitions that follow the acts: none for «تعيين الجلسة» once the prosecution of the court is resolved (lot 4هـ)', () => {
    // The prosecution of the court resolves to the prosecutors of the file's court, role standing and
    // account active (tests/integration/hearing-set.test.ts); the bailiff designated is resolved since lot 6أ.
    expect(unresolvedNotifyTargets(['case.hearing.set'])).toEqual([]);
    expect(unresolvedNotifyTargets(['case.hearing.set', 'case.bailiff.designate'])).toEqual([]);
  });

  it('knows every target the table uses', () => {
    for (const a of PROCEDURE_ACTIONS) for (const target of a.notifies) expect(NOTIFY_TARGETS, `${a.code}: ${target}`).toContain(target);
  });
});
