// V-09, written before the code, with the first act of Phase 3 that opens a time
// limit in view: a failure of the applier is recorded with its own cause, and a
// time-limit table that is not in force on the day a limit runs from is a
// declared refusal, not a fault.
//   - an act whose declared limit its executor did not state is recorded
//     case.action.refused with the cause LIMIT_NOT_STATED, not the one cause
//     EFFECT_NOT_HELD for every failure (the route still answers 500: the
//     declaration and the executor disagree, a fault of the platform);
//   - a limit whose trigger falls on a day no time-limit table is in force
//     fails the act with the cause NO_RULE_IN_FORCE, which the route answers as a
//     declared refusal (409 NO_TIME_LIMIT_RULE_IN_FORCE), recorded; nothing of the
//     act stays.
// For this file only, the core's table makes «ملاحظة إلى القاضي» open a limit
// its executor never states (it was «تصحيح التصنيف» until decision 120 removed
// that act); and the time-limit store answers «no table in force» when the test
// asks it to.
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { ACTIONS, type ProcedureAction } from '@mahkama/core';
import { applyDeclaredEffects, DeclaredEffectError } from '@/server/cases/effects';
import { caseSnapshot } from '@/server/cases/snapshot';
import { clock } from '@/server/clock';
import { eventTransaction } from '@/server/events/append';
import { login } from '../helpers/auth';
import { caseScenario } from '../helpers/cases';
import { capturingEvents, count } from '../helpers/db';
import { createUser, theCourt, type TestUser } from '../helpers/factories';
import { fileCase, giveSigningSecret } from '../helpers/filings';
import { describeResponse } from '../helpers/http';
import { useFreshDatabase } from '../helpers/reset';
import { loadRuleTables, makeModelCourt } from '../helpers/rules';

const store = vi.hoisted(() => ({ noTable: false }));

vi.mock('@mahkama/core', async (importOriginal) => {
  const core = await importOriginal<typeof import('@mahkama/core')>();
  const rule = core.ACTIONS['case.registration.note-to-judge'];
  if (!rule?.procedure) throw new Error('no declaration of case.registration.note-to-judge');
  return {
    ...core,
    ACTIONS: { ...core.ACTIONS, 'case.registration.note-to-judge': { ...rule, procedure: { ...rule.procedure, opens: ['CURE_DEFECTS'] } } },
  };
});

vi.mock('@/server/rules/store', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/server/rules/store')>();
  return {
    ...real,
    timeLimitRules: (day: Date) => {
      if (store.noTable) throw new real.NoRuleInForceError('TIME_LIMITS', day.toISOString().slice(0, 10));
      return real.timeLimitRules(day);
    },
  };
});

useFreshDatabase();

let lawyerUser: TestUser;
let registryUser: TestUser;
let secret: string;

beforeAll(async () => {
  const court = await theCourt();
  loadRuleTables();
  await makeModelCourt(court.id);
  lawyerUser = await createUser({ roles: ['LAWYER'], label: 'plaintiff-lawyer' });
  registryUser = await createUser({ roles: ['CLERK_REGISTRATION'], label: 'registry' });
  await createUser({ roles: ['COURT_PRESIDENT'], label: 'president' });
  secret = await giveSigningSecret(lawyerUser.id);
}, 120_000);

function declaration(code: string): ProcedureAction {
  const procedure = ACTIONS[code]?.procedure;
  if (!procedure) throw new Error(`no procedural act ${code}`);
  return procedure;
}

describe('the cause of a failure of the applier (V-09)', () => {
  it('records an act whose declared limit was not stated with its own cause', async () => {
    const { caseFileId } = await fileCase(await login(lawyerUser), secret, { exhibits: 1 });
    const registry = await login(registryUser);
    const { result, events } = await capturingEvents(() =>
      registry.post(`/api/v1/cases/${caseFileId}/actions/case.registration.note-to-judge`, { reason: 'CLASSIFICATION', text: 'note for the test' }),
    );
    expect(result.status, describeResponse(result)).toBe(500);
    expect(events.filter((e) => e.caseFileId === caseFileId).map((e) => ({ action: e.action, reason: e.details.reason }))).toEqual([
      { action: 'case.action.refused', reason: 'LIMIT_NOT_STATED' },
    ]);
  });

  it('fails an act whose limit runs from a day no time-limit table is in force, with the cause NO_RULE_IN_FORCE, and writes nothing', async () => {
    const scenario = await caseScenario({ status: 'IN_PREPARATION' });
    const rapporteur = { userId: scenario.users.rapporteur.id, roleAssignmentId: scenario.users.rapporteur.roleAssignmentId, role: 'JUDGE_RAPPORTEUR', viaDemoSwitch: false };
    const before = await caseSnapshot(scenario.caseFileId, clock.now());
    const events = await count(`SELECT count(*) FROM "Event" WHERE "caseFileId" = $1`, [scenario.caseFileId]);
    store.noTable = true;
    try {
      const failure = await eventTransaction((tx) =>
        applyDeclaredEffects(tx, {
          caseFileId: scenario.caseFileId,
          // A sample of an act that opens a limit itself: the order's own is left to its service (F4-09).
          action: { ...declaration('case.order.reply-deadline'), opens: ['REPLY'] },
          before: before!,
          actor: rapporteur,
          now: clock.now(),
          limits: { REPLY: [{ partyId: scenario.defendantPartyId, electronic: true, fixedDate: '2026-12-30' }] },
        }),
      ).catch((error: unknown) => error);
      expect(failure).toBeInstanceOf(DeclaredEffectError);
      expect((failure as DeclaredEffectError).reason).toBe('NO_RULE_IN_FORCE:REPLY');
      expect((failure as DeclaredEffectError).cause).toBe('NO_RULE_IN_FORCE');
      expect((failure as DeclaredEffectError).declaredRefusal).toBe(true);
    } finally {
      store.noTable = false;
    }
    expect(await count(`SELECT count(*) FROM "TimeLimit" WHERE "caseFileId" = $1`, [scenario.caseFileId])).toBe(0);
    expect(await count(`SELECT count(*) FROM "Event" WHERE "caseFileId" = $1`, [scenario.caseFileId])).toBe(events);
  });

  it('names each cause, and makes only a table not in force a declared refusal', () => {
    const of = (reason: string) => new DeclaredEffectError('case.x', reason);
    expect(of('NOT_HELD').cause).toBe('EFFECT_NOT_HELD');
    expect(of('NO_FILE').cause).toBe('NO_FILE');
    for (const reason of ['LIMIT_NOT_STATED:CURE_DEFECTS', 'LIMIT_NOT_DECLARED:APPEAL', 'NOT_A_PARTY:REPLY', 'TRIGGER_AFTER_ACT:REPLY', 'TRIGGER_BEFORE_FILE:REPLY', 'NO_RULE:REPLY', 'FIXED_DATE:REPLY', 'FIXED_DATE_BEFORE_TRIGGER:REPLY']) {
      expect(of(reason).cause, reason).toBe(reason.split(':')[0]);
      expect(of(reason).declaredRefusal, reason).toBe(false);
    }
    expect(of('NO_RULE_IN_FORCE:REPLY').declaredRefusal).toBe(true);
  });
});
