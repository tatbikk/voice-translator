// Review of lot 6أ, 6A-R-1, written before the fix: the bailiff reads and acts on an envelope only under his role of
// the file's court (art. 87: the bailiff designated stands in the district of the court). A bailiff who holds a role
// in another court too, and whose role in the file's court was withdrawn, meets an envelope that does not exist.
import { describe, expect, it } from 'vitest';
import { authorize, type EnvelopeSnapshot, type UserSubject } from '../src/index';

const BAILIFF = '11111111-1111-4111-8111-111111111111';
const COURT_A = '22222222-2222-4222-8222-222222222222';
const COURT_B = '33333333-3333-4333-8333-333333333333';
const CONTEXT = { mode: 'demo' as const, demoToolsEnabled: true, now: new Date('2027-03-01T10:00:00Z') };

const subject = (courtId: string | null): UserSubject => ({
  kind: 'user',
  userId: BAILIFF,
  role: 'BAILIFF',
  roleAssignmentId: 'ra-bailiff',
  courtId,
  panelId: null,
  organizationId: null,
  isDemoAccount: false,
  roleCount: 2,
  verificationStatus: 'VERIFIED_SIMULATED',
});
const envelope: EnvelopeSnapshot = {
  envelopeId: '44444444-4444-4444-8444-444444444444',
  caseFileId: '55555555-5555-4555-8555-555555555555',
  courtId: COURT_A,
  purpose: 'SERVICE',
  agentUserId: BAILIFF,
  status: 'DISPATCHED',
  facts: [],
  deadlines: [],
};

describe('the envelope under the bailiff’s role of the file’s court only (6A-R-1)', () => {
  it('is his under his role of the file’s court', () => {
    expect(authorize(subject(COURT_A), 'envelope.view', { kind: 'envelope', snapshot: envelope }, CONTEXT).allowed).toBe(true);
    expect(authorize(subject(COURT_A), 'envelope.accept', { kind: 'envelope', snapshot: envelope }, CONTEXT).allowed).toBe(true);
  });

  it('does not exist under his role of another court, nor under a role of no court', () => {
    for (const courtId of [COURT_B, null]) {
      for (const action of ['envelope.view', 'envelope.accept', 'envelope.decline', 'envelope.start']) {
        expect(authorize(subject(courtId), action, { kind: 'envelope', snapshot: envelope }, CONTEXT)).toEqual({ allowed: false, reason: 'NOT_FOUND' });
      }
    }
  });
});
