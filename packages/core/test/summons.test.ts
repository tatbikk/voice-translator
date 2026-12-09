// Phase 3, lot 4و, written before the code: «استدعاء الأطراف وتبليغ المقال الافتتاحي», «إعادة الاستدعاء»
// and «الأمر بالتبليغ بطريقة أخرى» (arts. 81, 83, 101; plan of lot 4, decisions 5, 6 and 7; memo rows
// 18, 44, 45 and 46; decisions 85, 86, 100 and 106). What the core decides of them:
//   - who is summoned: every party of the suit by the same order (decision 85), and which of them is
//     «الطرف الآخر» of art. 101, who receives the copy of the application and the notice to file briefs;
//   - the channel of each summons: the law's (originalServiceChannel, lot 4d) unless the rapporteur
//     ordered another (art. 83, decision 86); never the electronic account of a party who has none
//     (plan decision 5), even if it was ordered once;
//   - the summons code: long, of a fixed alphabet, read back whatever case and separators the holder
//     types (its value and format a presumption, decision 100);
//   - an envelope superseded before «تنفيذ» stays the court's, as a ready one does (memo row 40);
//   - the events of the three acts hold identifiers and codes only, never the reason or a code.
import { describe, expect, it } from 'vitest';
import {
  answeringSide,
  channelOrderAllowed,
  envelopeVisible,
  formatSummonsCode,
  hasServiceAccount,
  normalizeSummonsCode,
  orderableChannels,
  ORDERED_CHANNELS,
  PROCEDURE_ACTIONS,
  SUMMONS_CODE_BYTES,
  SUMMONS_CODE_LENGTH,
  summonedSide,
  summonsChannel,
  summonsGroup,
  validateEventDetails,
  type CaseSnapshot,
  type RoleCode,
  type ServiceChannelParty,
  type UserSubject,
} from '../src/index';

const COURT = '22222222-2222-4222-8222-222222222222';
const ME = '11111111-1111-4111-8111-111111111111';
const someone = '11111111-1111-4111-8111-111111111112';
const FILE = '77777777-7777-4777-8777-777777777777';
const DOC = '55555555-5555-4555-8555-555555555555';
const PARTY = '44444444-4444-4444-8444-444444444441';
const ENVELOPE = '66666666-6666-4666-8666-666666666666';

const base: ServiceChannelParty = { counselUserIds: [], litigantUserId: null, eServiceAccepted: false, organizationId: null, publicEntityKind: null };

describe('who is summoned (decision 85, art. 101)', () => {
  it('every party of the suit in first instance: the plaintiff with the defendants and the guarantor', () => {
    for (const side of ['PLAINTIFF', 'DEFENDANT', 'GUARANTOR'] as const) expect(summonedSide('FIRST_INSTANCE', side), side).toBe(true);
    for (const side of ['APPELLANT', 'RESPONDENT', 'ENFORCEMENT_CREDITOR', 'ENFORCEMENT_DEBTOR', 'GARNISHEE'] as const) {
      expect(summonedSide('FIRST_INSTANCE', side), side).toBe(false);
    }
  });

  it('the parties of the appeal in appeal, and nobody in an enforcement file', () => {
    expect(summonedSide('APPEAL', 'APPELLANT')).toBe(true);
    expect(summonedSide('APPEAL', 'RESPONDENT')).toBe(true);
    expect(summonedSide('APPEAL', 'PLAINTIFF')).toBe(false);
    for (const side of ['ENFORCEMENT_CREDITOR', 'ENFORCEMENT_DEBTOR', 'GARNISHEE'] as const) expect(summonedSide('ENFORCEMENT', side), side).toBe(false);
  });

  it('the other side of art. 101 receives the copy of the application and the notice; the claimant does not', () => {
    for (const side of ['DEFENDANT', 'GUARANTOR', 'RESPONDENT'] as const) expect(answeringSide(side), side).toBe(true);
    for (const side of ['PLAINTIFF', 'APPELLANT'] as const) expect(answeringSide(side), side).toBe(false);
  });
});

describe('the channel of a summons (art. 83, plan decision 5, decision 86)', () => {
  it('the law’s when nothing was ordered: an account for counsel, an accepting litigant or a public administration; else the bailiff', () => {
    expect(summonsChannel({ ...base, counselUserIds: [someone] }, null)).toBe('ELECTRONIC');
    expect(summonsChannel({ ...base, litigantUserId: someone, eServiceAccepted: true }, null)).toBe('ELECTRONIC');
    expect(summonsChannel({ ...base, litigantUserId: someone, eServiceAccepted: false }, null)).toBe('BAILIFF');
    expect(summonsChannel({ ...base, organizationId: someone, publicEntityKind: 'STATE' }, null)).toBe('ELECTRONIC');
    // A local authority is not served by the platform alone (decision 106).
    expect(summonsChannel({ ...base, organizationId: someone, publicEntityKind: 'LOCAL_AUTHORITY' }, null)).toBe('BAILIFF');
    expect(summonsChannel(base, null)).toBe('BAILIFF');
  });

  it('the channel the rapporteur ordered, over the law’s', () => {
    for (const channel of ['CLERK', 'ADMINISTRATIVE', 'REGISTERED_MAIL'] as const) {
      expect(summonsChannel(base, channel), channel).toBe(channel);
      expect(summonsChannel({ ...base, counselUserIds: [someone] }, channel), channel).toBe(channel);
    }
    expect(summonsChannel({ ...base, counselUserIds: [someone] }, 'ELECTRONIC')).toBe('ELECTRONIC');
  });

  it('never the electronic account of a party who has none, even when it was ordered once', () => {
    expect(summonsChannel(base, 'ELECTRONIC')).toBe('BAILIFF');
    expect(summonsChannel({ ...base, litigantUserId: someone, eServiceAccepted: false }, 'ELECTRONIC')).toBe('BAILIFF');
  });

  it('the rapporteur may order the clerk, the administrative way or registered mail to anyone, the account only to whom has one', () => {
    expect(ORDERED_CHANNELS).toEqual(['CLERK', 'ADMINISTRATIVE', 'REGISTERED_MAIL', 'ELECTRONIC']);
    expect(ORDERED_CHANNELS).not.toContain('BAILIFF');
    for (const channel of ['CLERK', 'ADMINISTRATIVE', 'REGISTERED_MAIL'] as const) expect(channelOrderAllowed(channel, base), channel).toBe(true);
    expect(channelOrderAllowed('ELECTRONIC', base)).toBe(false);
    expect(channelOrderAllowed('ELECTRONIC', { ...base, organizationId: someone, publicEntityKind: 'LOCAL_AUTHORITY' })).toBe(false);
    expect(channelOrderAllowed('ELECTRONIC', { ...base, counselUserIds: [someone] })).toBe(true);
    expect(hasServiceAccount(base)).toBe(false);
    expect(hasServiceAccount({ ...base, litigantUserId: someone, eServiceAccepted: true })).toBe(true);
  });
});

describe('the summons code (memo row 18, decision 100)', () => {
  const bytes = (fill: number) => new Uint8Array(SUMMONS_CODE_BYTES).fill(fill);

  it('is twenty symbols of an alphabet with no I, L, O nor U, in groups of four', () => {
    expect(SUMMONS_CODE_LENGTH).toBe(20);
    expect(SUMMONS_CODE_BYTES * 8).toBeGreaterThanOrEqual(SUMMONS_CODE_LENGTH * 5);
    const code = formatSummonsCode(Uint8Array.from({ length: SUMMONS_CODE_BYTES }, (_, i) => i * 37 + 11));
    expect(code).toMatch(/^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){4}$/);
    expect(formatSummonsCode(bytes(0))).toBe('0000-0000-0000-0000-0000');
    expect(formatSummonsCode(bytes(255))).toBe('ZZZZ-ZZZZ-ZZZZ-ZZZZ-ZZZZ');
  });

  it('depends on every one of its hundred bits', () => {
    const seen = new Set<string>();
    for (let bit = 0; bit < SUMMONS_CODE_LENGTH * 5; bit++) {
      const b = bytes(0);
      b[Math.floor(bit / 8)] = 0x80 >> bit % 8;
      seen.add(formatSummonsCode(b));
    }
    expect(seen.size).toBe(SUMMONS_CODE_LENGTH * 5);
  });

  it('refuses too few random bytes', () => {
    expect(() => formatSummonsCode(new Uint8Array(SUMMONS_CODE_BYTES - 1))).toThrow();
  });

  it('is read back whatever case, spaces and dashes the holder types, and the letters read as digits', () => {
    const code = formatSummonsCode(Uint8Array.from({ length: SUMMONS_CODE_BYTES }, (_, i) => 200 - i * 13));
    expect(normalizeSummonsCode(code)).toBe(code);
    expect(normalizeSummonsCode(code.toLowerCase())).toBe(code);
    expect(normalizeSummonsCode(` ${code.replaceAll('-', ' ')} `)).toBe(code);
    expect(normalizeSummonsCode(code.replaceAll('-', ''))).toBe(code);
    expect(normalizeSummonsCode('O0I1-L000-0000-0000-0000')).toBe('0011-1000-0000-0000-0000');
  });

  it('refuses what is not a code: too short, too long, a symbol outside the alphabet', () => {
    for (const input of ['', '0000-0000-0000-0000', '0000-0000-0000-0000-0000-0', 'UUUU-0000-0000-0000-0000', '0000-0000-0000-0000-000!', '٠٠٠٠-0000-0000-0000-0000']) {
      expect(normalizeSummonsCode(input), input).toBeNull();
    }
  });
});

describe('who sees a superseded envelope (memo row 40)', () => {
  const subject = (role: RoleCode, userId = ME, courtId: string | null = COURT): UserSubject => ({
    kind: 'user',
    userId,
    role,
    roleAssignmentId: '33333333-3333-4333-8333-333333333333',
    courtId,
    panelId: null,
    organizationId: null,
    isDemoAccount: true,
    roleCount: 1,
    verificationStatus: 'VERIFIED_SIMULATED',
  });
  const file: CaseSnapshot = {
    caseFileId: FILE,
    kind: 'FIRST_INSTANCE',
    status: 'IN_NOTIFICATION',
    courtId: COURT,
    panelId: null,
    administrativeCourt: false,
    rapporteurUserId: someone,
    expertUserId: null,
    facts: ['ENVELOPES_READY', 'HEARING_SET'],
    parties: [{ partyId: PARTY, side: 'PLAINTIFF', counselUserIds: [ME], litigantUserId: null, organizationId: null, facts: [] }],
    deadlines: [],
    nextSignerUserIds: [],
    minutesNextSignerUserIds: [],
    garnisheeOrganizationIds: [],
    summonsCodeHolderUserIds: [],
    cassationAccreditedUserIds: [],
    procedure: 'WRITTEN',
    presidentDeputyUserIds: [],
  };

  it('superseded before «تنفيذ», it never left the court: the court’s side alone reads it', () => {
    expect(envelopeVisible(subject('JUDGE_RAPPORTEUR', someone), file, 'SUPERSEDED')).toBe(true);
    expect(envelopeVisible(subject('CLERK_NOTIFICATION'), file, 'SUPERSEDED')).toBe(true);
    for (const role of ['LAWYER', 'LITIGANT', 'PUBLIC_PROSECUTOR', 'BAILIFF'] as const) {
      expect(envelopeVisible(subject(role, ME, null), file, 'SUPERSEDED'), role).toBe(false);
    }
  });
});

describe('the events of the summons and of another channel hold no free text (memo rows 18, 26 and 46)', () => {
  it('records the summons by its order, its hearing and its count of envelopes', () => {
    expect(validateEventDetails('case.summons.ordered', { caseFileId: FILE, documentId: DOC, hearingId: DOC, envelopes: 3 })).toBeTruthy();
    expect(validateEventDetails('case.summons.reissued', { caseFileId: FILE, documentId: DOC, hearingId: DOC, envelopes: 1, superseded: 1 })).toBeTruthy();
    expect(validateEventDetails('case.envelope.superseded', { caseFileId: FILE, envelopeId: ENVELOPE, partyId: PARTY, byEnvelopeId: ENVELOPE })).toBeTruthy();
    expect(validateEventDetails('case.service.channel-ordered', { caseFileId: FILE, documentId: DOC, orderId: DOC, partyId: PARTY, channel: 'CLERK' })).toBeTruthy();
  });

  it('refuses a code, a reason or a name in them', () => {
    expect(() => validateEventDetails('case.summons.ordered', { caseFileId: FILE, documentId: DOC, hearingId: DOC, envelopes: 3, code: 'ABCD-EFGH-JKMN-PQRS-TVWX' })).toThrow();
    expect(() => validateEventDetails('case.service.channel-ordered', { caseFileId: FILE, documentId: DOC, orderId: DOC, partyId: PARTY, channel: 'CLERK', reason: 'غياب المفوض' })).toThrow();
    expect(() => validateEventDetails('case.service.channel-ordered', { caseFileId: FILE, documentId: DOC, orderId: DOC, partyId: PARTY, channel: 'BAILIFF' })).toThrow();
    expect(() => validateEventDetails('case.envelope.superseded', { caseFileId: FILE, envelopeId: ENVELOPE, partyId: 'شركة باء', byEnvelopeId: ENVELOPE })).toThrow();
  });
});

// Review of lot 4و (docs/security/phase-3-lot4و-review.md), written before the fixes.
describe('review of lot 4و: the acts of the first instance, the groups of the summons and the channels offered', () => {
  it('summons, summons again and orders another channel in first instance alone: never in an appeal file (finding 1)', () => {
    for (const code of ['case.summons.order', 'case.summons.reissue', 'case.service.order-channel']) {
      expect(PROCEDURE_ACTIONS.find((a) => a.code === code)?.kinds, code).toEqual(['FIRST_INSTANCE']);
    }
  });

  it('lists the guarantor in a group of his own, never among the defendants (finding 2)', () => {
    expect(summonsGroup('PLAINTIFF')).toBe('CLAIMANTS');
    expect(summonsGroup('DEFENDANT')).toBe('DEFENDANTS');
    expect(summonsGroup('GUARANTOR')).toBe('GUARANTORS');
  });

  it('offers the electronic account only when every party ticked has one, and none ticked offers it to nobody (finding 3)', () => {
    const others = ORDERED_CHANNELS.filter((c) => c !== 'ELECTRONIC');
    expect(orderableChannels([])).toEqual(others);
    expect(orderableChannels([false])).toEqual(others);
    expect(orderableChannels([true, false])).toEqual(others);
    expect(orderableChannels([true])).toEqual([...ORDERED_CHANNELS]);
    expect(orderableChannels([true, true])).toEqual([...ORDERED_CHANNELS]);
  });
});
