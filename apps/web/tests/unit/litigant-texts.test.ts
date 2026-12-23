// Phase 4, lot 4ك, written before the code: the fixed texts for the litigant (conception, lines 139 and 401; decision 137, item 1;
// س126). They are written, never generated: every state of a file has its text, and every notification either has one or is
// stated never to reach a litigant, so that a new notification cannot reach him without a decision.
import { describe, expect, it } from 'vitest';
import { CASE_STATUSES } from '@mahkama/core';
import { MESSAGES } from '@/i18n/messages';
import { litigantNoticeKey, NOT_FOR_LITIGANTS, noticeCode } from '@/components/shell/litigant-texts';

const ar = MESSAGES.ar;
const OWN = new Set(['empty', 'everyFile', 'filtered', 'markRead', 'read', 'unread', 'open']);
const templates = Object.keys(ar).filter((k) => k.startsWith('notifications.') && !OWN.has(k.slice('notifications.'.length)));

describe('the fixed texts for the litigant', () => {
  it('say of every state of a file where the case stands and what may follow', () => {
    for (const status of CASE_STATUSES) {
      for (const part of ['now', 'next']) expect(ar[`litigant.stage.${status}.${part}`], `${status}.${part}`).toBeTruthy();
    }
  });

  it('explain every notification a litigant may receive, and name every one he may not', () => {
    expect(templates.length).toBeGreaterThan(100);
    for (const template of templates) {
      const key = litigantNoticeKey(template);
      const never = NOT_FOR_LITIGANTS.includes(noticeCode(template));
      expect(never, `${template}: explained and stated never to reach a litigant, or neither`).toBe(key === null);
      if (key !== null) expect(ar[key], key).toBeTruthy();
    }
    for (const code of NOT_FOR_LITIGANTS) expect(templates.map(noticeCode), code).toContain(code);
  });

  it('are marked as awaiting their approval, predict nothing and advise nothing', () => {
    expect(ar['litigant.provisional']).toBeTruthy();
    const texts = Object.entries(ar).filter(([k]) => k.startsWith('litigant.'));
    expect(texts.length).toBeGreaterThan(24);
    for (const [key, text] of texts) expect(text, key).not.toMatch(/ستربح|ستخسر|ننصحكم|حظوظ|من المرجح|غالبا ما يحكم/);
  });
});
