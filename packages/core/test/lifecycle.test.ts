// Phase 3, شطر 5ب (decisions 130 and 131): which roles may be used, and who is served in his account.
import { describe, expect, it } from 'vitest';
import { lifecycleReasonAllowed, roleUsable, servedInAccount, type RoleInUse } from '../src/lifecycle';

const lawyer: RoleInUse = { role: 'LAWYER', revoked: false, accountDisabled: false, barStanding: 'PRACTISING' };

describe('roleUsable', () => {
  it('a withdrawn capacity, a disabled account and a lawyer who does not practise use no role', () => {
    expect(roleUsable(lawyer)).toBe(true);
    expect(roleUsable({ ...lawyer, revoked: true })).toBe(false);
    expect(roleUsable({ ...lawyer, accountDisabled: true })).toBe(false);
    expect(roleUsable({ ...lawyer, barStanding: 'SUSPENDED' })).toBe(false);
    expect(roleUsable({ ...lawyer, barStanding: 'STRUCK_OFF' })).toBe(false);
  });

  it('the standing is a lawyer\'s alone: it does not bind another role', () => {
    expect(roleUsable({ ...lawyer, role: 'JUDGE_RAPPORTEUR', barStanding: 'SUSPENDED' })).toBe(true);
  });
});

describe('servedInAccount', () => {
  it('counsel is served in his account by a usable lawyer\'s role, the litigant by a usable litigant\'s role', () => {
    expect(servedInAccount('COUNSEL', [lawyer])).toBe(true);
    expect(servedInAccount('COUNSEL', [{ ...lawyer, barStanding: 'SUSPENDED' }])).toBe(false);
    expect(servedInAccount('COUNSEL', [{ ...lawyer, role: 'LITIGANT' }])).toBe(false);
    expect(servedInAccount('LITIGANT', [{ ...lawyer, role: 'LITIGANT' }])).toBe(true);
    expect(servedInAccount('LITIGANT', [{ ...lawyer, role: 'LITIGANT', accountDisabled: true }])).toBe(false);
    expect(servedInAccount('COUNSEL', [])).toBe(false);
  });
});

describe('the reasons of each act', () => {
  it('are closed lists, and a reason of one act is refused for another', () => {
    expect(lifecycleReasonAllowed('disable', 'END_OF_DUTIES')).toBe(true);
    expect(lifecycleReasonAllowed('disable', 'ERROR_CORRECTION')).toBe(false);
    expect(lifecycleReasonAllowed('enable', 'END_OF_DUTIES')).toBe(false);
    expect(lifecycleReasonAllowed('standing', 'BAR_DECISION')).toBe(true);
    expect(lifecycleReasonAllowed('revoke', 'WHIM')).toBe(false);
  });
});
