// Phase 4, lot 4ط, written before the code: the claims filed in the course of a case (docs/phases/phase-4.md, «الشطر 4ط»;
// arts. 26, 69, 106, 173 and 176; س117): who may file which, how they are counted among the claims of the file, and when.
import { describe, expect, it } from 'vitest';
import {
  BRIEF_KINDS,
  BriefClaimsSchema,
  briefClaimsIssue,
  briefKindAllowed,
  CLAIM_BRIEF_KINDS,
  claimCategoryOf,
  claimsAdmitted,
  type BriefKind,
  type PartySide,
} from '../src/index';

const ANSWERING: readonly PartySide[] = ['DEFENDANT', 'GUARANTOR', 'RESPONDENT'];

describe('lot 4ط: the kind of a claim filed in the course of a case', () => {
  it('leaves the counter claim to the side that answers, and the additional and corrective applications to the claimant', () => {
    for (const side of ANSWERING) {
      expect(briefKindAllowed('COUNTER_CLAIM', side)).toBe(true);
      expect(briefKindAllowed('ADDITIONAL_APPLICATION', side)).toBe(false);
      expect(briefKindAllowed('CORRECTIVE_APPLICATION', side)).toBe(false);
    }
    expect(briefKindAllowed('COUNTER_CLAIM', 'PLAINTIFF')).toBe(false);
    expect(briefKindAllowed('ADDITIONAL_APPLICATION', 'PLAINTIFF')).toBe(true);
    expect(briefKindAllowed('CORRECTIVE_APPLICATION', 'PLAINTIFF')).toBe(true);
  });

  it('leaves the incidental claim and every brief to either side', () => {
    for (const kind of ['INCIDENTAL_CLAIM', 'REPLY', 'REJOINDER', 'POST_EXPERTISE'] as const)
      for (const side of ['PLAINTIFF', 'DEFENDANT'] as const) expect(briefKindAllowed(kind, side)).toBe(true);
  });

  it('counts a claim among the counter claims only when the answering side makes it, and never among the principal ones', () => {
    expect(claimCategoryOf('COUNTER_CLAIM', 'DEFENDANT')).toBe('COUNTER');
    expect(claimCategoryOf('REPLY', 'DEFENDANT')).toBe('COUNTER');
    expect(claimCategoryOf('INCIDENTAL_CLAIM', 'DEFENDANT')).toBe('INCIDENTAL');
    for (const kind of BRIEF_KINDS) expect(['COUNTER', 'INCIDENTAL']).toContain(claimCategoryOf(kind, 'DEFENDANT'));
    for (const kind of BRIEF_KINDS) expect(claimCategoryOf(kind, 'PLAINTIFF')).toBe('INCIDENTAL');
  });
});

describe('lot 4ط: the claims of a brief', () => {
  it('are required of every claim, save the corrective application', () => {
    const needed: readonly BriefKind[] = CLAIM_BRIEF_KINDS.filter((k) => k !== 'CORRECTIVE_APPLICATION');
    for (const kind of needed) expect(briefClaimsIssue(kind, 0)).toBe('CLAIMS_REQUIRED');
    for (const kind of BRIEF_KINDS.filter((k) => !needed.includes(k))) expect(briefClaimsIssue(kind, 0)).toBeNull();
    for (const kind of BRIEF_KINDS) expect(briefClaimsIssue(kind, 1)).toBeNull();
  });

  it('are admitted at first instance until the case is declared ready (art. 106), and not on appeal', () => {
    for (const status of ['IN_NOTIFICATION', 'IN_PREPARATION', 'IN_EXPERTISE'] as const) {
      expect(claimsAdmitted('FIRST_INSTANCE', status)).toBe(true);
      expect(claimsAdmitted('APPEAL', status)).toBe(false);
    }
    for (const status of ['REGISTERED', 'READY', 'IN_DELIBERATION', 'JUDGMENT_ISSUED'] as const) expect(claimsAdmitted('FIRST_INSTANCE', status)).toBe(false);
  });

  it('are read strictly: a known nature, a whole amount, nothing else', () => {
    const good = { nature: 'DAMAGES', amountCents: 6_000_000 };
    expect(BriefClaimsSchema.safeParse([good, { nature: 'COSTS', amountCents: null, description: 'الصائر' }]).success).toBe(true);
    for (const bad of [
      { ...good, nature: 'ANYTHING' },
      { ...good, amountCents: -1 },
      { ...good, amountCents: 1.5 },
      { ...good, amountCents: 0 },
      { ...good, amountCents: '6000000' },
      { ...good, feeCents: 1 },
      { nature: 'DAMAGES' },
    ]) expect(BriefClaimsSchema.safeParse([bad]).success, JSON.stringify(bad)).toBe(false);
    expect(BriefClaimsSchema.safeParse(Array.from({ length: 51 }, () => good)).success).toBe(false);
  });
});
