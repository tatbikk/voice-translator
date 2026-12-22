// The repairs a release writes in the event log are no act of the procedure: none of them shows on
// the timeline of a file, for any reader (independent review of V-01 and V-03).
import { describe, expect, it } from 'vitest';
import { EVENT_TYPES } from '@mahkama/core';
import { translate } from '@/i18n/translate';
import { exchangeLimitVisible, timelineVisible } from '@/server/cases/view';

const FILE = '00000000-0000-4000-8000-000000000001';
const DOCUMENT = '00000000-0000-4000-8000-000000000002';

describe('the repairs of a release on the timeline', () => {
  const repairs: [string, Record<string, unknown>][] = [
    ['document.visibility.corrected', { documentId: DOCUMENT, caseFileId: FILE, fromVisibility: 'CASE', toVisibility: 'DEPOSITOR_AND_COURT', migration: 'm' }],
    ['demo.parties.completed', { caseFileId: FILE, parties: 2, addresses: 2, unmatched: 0 }],
    ['demo.case.type.recoded', { caseFileId: FILE, fromType: 'x', toType: '1201' }],
  ];
  for (const [action, details] of repairs) {
    it(`${action} is shown to no one, not even the court that sees the document`, () => {
      for (const [panelSide, courtSide] of [[true, true], [false, true], [false, false]] as const) {
        expect(timelineVisible(action, details, new Set([DOCUMENT]), panelSide, courtSide)).toBe(false);
      }
    });
  }

  it('an act of the procedure still is', () => {
    expect(timelineVisible('case.transition.recorded', { action: 'case.registry.stamp' }, new Set(), false, false)).toBe(true);
  });

  // Review of lot 4 (L4-R-01): the rapporteur opening a file is the court's own work; read by the
  // parties it would date the assignment that decision 113 keeps from them.
  it('the opening of a file by its rapporteur is shown to the court alone', () => {
    expect(timelineVisible('case.file.opened', { caseFileId: FILE }, new Set(), false, false)).toBe(false);
    expect(timelineVisible('case.file.opened', { caseFileId: FILE }, new Set(), false, true)).toBe(true);
  });

  // Lot 4هـ (art. 119): the expert's request for more money is the court's to decide; no party reads it.
  it('the request to raise the fees is shown to the court alone', () => {
    for (const [action, details] of [
      ['case.expert.fee-raise-requested', { caseFileId: FILE, investigationId: FILE }],
      ['case.transition.recorded', { action: 'case.expert.request-fee-raise' }],
    ] as const) {
      expect(timelineVisible(action, details, new Set(), false, false)).toBe(false);
      expect(timelineVisible(action, details, new Set(), false, true)).toBe(true);
    }
  });

  // Review of lot 4هـ (R4E-6): a report being drafted is its author's alone, as a brief is.
  it('no one reads that a report is being drafted', () => {
    for (const action of ['expert.report-draft.created', 'expert.report-draft.updated']) {
      for (const courtSide of [true, false]) expect(timelineVisible(action, { caseFileId: FILE, draftId: DOCUMENT }, new Set(), courtSide, courtSide)).toBe(false);
    }
  });

  it('every event of a measure and of its expert is named on the timeline', () => {
    const shown = Object.keys(EVENT_TYPES).filter((action) => action.startsWith('case.investigation.') || action.startsWith('case.expert.'));
    expect(shown.length).toBeGreaterThan(12);
    for (const action of shown) expect(translate('ar', `case.timeline.event.${action}`), action).not.toBe(`case.timeline.event.${action}`);
  });
});

describe('the limits a party may not read leave its timeline (review of lot 4ز, R4G-3 and R4G-10)', () => {
  const LIMIT = '30000000-0000-4000-8000-000000000001';
  const shown = (action: string, details: Record<string, unknown>, courtSide: boolean, limits: string[]) => timelineVisible(action, details, new Set(), false, courtSide, new Set(), new Set(), new Set(limits));

  it('hides every event of a limit not shown to it, an extension by an outage included', () => {
    for (const action of ['case.time-limit.opened', 'case.time-limit.extended', 'case.time-limit.extension-confirmed', 'case.time-limit.met']) {
      expect(shown(action, { timeLimitId: LIMIT }, false, []), action).toBe(false);
      expect(shown(action, { timeLimitId: LIMIT }, false, [LIMIT]), action).toBe(true);
      expect(shown(action, { timeLimitId: LIMIT }, true, []), action).toBe(true);
    }
  });

  it('shows a party neither an event nor a limit this version does not know', () => {
    expect(shown('case.of-a-later-version', {}, false, [])).toBe(false);
    expect(shown('case.of-a-later-version', {}, true, [])).toBe(true);
    expect(exchangeLimitVisible({ ruleCode: 'OF_A_LATER_VERSION', partyId: null }, () => true)).toBe(false);
    expect(exchangeLimitVisible({ ruleCode: 'APPEAL', partyId: null }, () => true)).toBe(true);
  });
});
