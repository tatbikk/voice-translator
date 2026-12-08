// Decision 115, lot 1 (docs/security/phase-2-memo.md, row 29), written before the
// code: nobody changes a file's case-type code once it is numbered. «تصحيح
// التصنيف» is no longer an act of the table, so:
//   - a direct request for it, by the registry clerk who held it, before and
//     after the stamp, or by anyone else, is refused as an action that does not
//     exist, exactly as the request to reject the application is, and recorded
//     the same way; it changes neither the code, nor the case type, nor the
//     referrals, nor the notifications, even on a file whose referrals the old
//     act would have recomputed (independent review IR-01);
//   - a file that carries the event of a classification corrected before the
//     decision still shows it on its timeline with its label and its basis, its
//     notifications still read as written, and the event chain still verifies.
import { beforeAll, describe, expect, it } from 'vitest';
import type { UserSubject } from '@mahkama/core';
import { caseSnapshot } from '@/server/cases/snapshot';
import { caseView } from '@/server/cases/view';
import { appendEvent, eventTransaction } from '@/server/events/append';
import { verifyEventChain } from '@/server/events/verify';
import { createNotification, notificationPage } from '@/server/notifications/service';
import { translate } from '@/i18n/translate';
import { notificationText } from '@/components/shell/notification-text';
import { login } from '../helpers/auth';
import { capturingEvents, count, one, sql, type EventRow } from '../helpers/db';
import { createUser, theCourt, type TestUser } from '../helpers/factories';
import { fileCase, giveSigningSecret, type FiledCase } from '../helpers/filings';
import { describeResponse, type Client } from '../helpers/http';
import { useFreshDatabase } from '../helpers/reset';
import { loadRuleTables, makeModelCourt } from '../helpers/rules';

useFreshDatabase();

const REMOVED = 'case.registration.reclassify';

interface Cast {
  readonly lawyer: TestUser;
  readonly registry: TestUser;
  readonly president: TestUser;
  readonly prosecutor: TestUser;
}
let cast: Cast;
let secret: string;
let filed: FiledCase;

beforeAll(async () => {
  const court = await theCourt();
  loadRuleTables();
  await makeModelCourt(court.id);
  cast = {
    lawyer: await createUser({ roles: ['LAWYER'], label: 'plaintiff-lawyer' }),
    registry: await createUser({ roles: ['CLERK_REGISTRATION'], label: 'registry' }),
    president: await createUser({ roles: ['COURT_PRESIDENT'], label: 'president' }),
    prosecutor: await createUser({ roles: ['PUBLIC_PROSECUTOR'], label: 'prosecutor' }),
  };
  secret = await giveSigningSecret(cast.lawyer.id);
  filed = await fileCase(await login(cast.lawyer), secret, { exhibits: 1 });
}, 120_000);

async function subjectOf(user: TestUser): Promise<UserSubject> {
  const row = await one<{ role: UserSubject['role']; courtId: string | null; panelId: string | null; organizationId: string | null }>(
    `SELECT role, "courtId", "panelId", "organizationId" FROM "RoleAssignment" WHERE id = $1`,
    [user.roleAssignmentId],
  );
  return {
    kind: 'user',
    userId: user.id,
    role: row.role,
    roleAssignmentId: user.roleAssignmentId,
    courtId: row.courtId,
    panelId: row.panelId,
    organizationId: row.organizationId,
    isDemoAccount: false,
    roleCount: 1,
    verificationStatus: 'VERIFIED_SIMULATED',
  };
}

/** What a reclassification would have changed on the file, and what it would have written beside it. */
async function stateOf(caseFileId: string) {
  return {
    file: await one<{ code: number; caseType: string | null; number: number; nationalRef: string; classificationCorrectedAt: Date | null; referredToProsecutionAt: Date | null }>(
      `SELECT code, "caseType", number, "nationalRef", "classificationCorrectedAt", "referredToProsecutionAt" FROM "CaseFile" WHERE id = $1`,
      [caseFileId],
    ),
    referrals: await count(`SELECT count(*) FROM "CaseReferral" WHERE "caseFileId" = $1`, [caseFileId]),
    notifications: await count(`SELECT count(*) FROM "Notification" WHERE "caseFileId" = $1`, [caseFileId]),
  };
}

/** The refusal as the client and the event log see it. */
async function refusalOf(client: Client, caseFileId: string, action: string, body: Record<string, unknown>) {
  const { result, events } = await capturingEvents(() => client.post(`/api/v1/cases/${caseFileId}/actions/${action}`, body));
  return {
    answer: { status: result.status, code: result.code },
    recorded: events.map((e: EventRow) => ({ action: e.action, outcome: e.outcome, details: e.details })),
    described: describeResponse(result),
  };
}

describe('«تصحيح التصنيف» is no act of the table any more (decision 115; memo row 29)', () => {
  it('refuses the registry clerk’s direct request as an action that does not exist, recorded as the request to reject the application is', async () => {
    const registry = await login(cast.registry);
    const before = await stateOf(filed.caseFileId);
    const removed = await refusalOf(registry, filed.caseFileId, REMOVED, { caseType: '8203' });
    const reject = await refusalOf(registry, filed.caseFileId, 'case.registration.reject', {});
    expect(removed.answer, removed.described).toEqual({ status: 404, code: 'NOT_FOUND' });
    expect(removed.recorded).toEqual([{ action: 'access.denied', outcome: 'DENIED', details: { step: 'AUTHZ', reason: 'NOT_FOUND', target: 'cases.action' } }]);
    expect(removed.answer).toEqual(reject.answer);
    expect(removed.recorded).toEqual(reject.recorded);
    expect(await stateOf(filed.caseFileId)).toEqual(before);
  });

  it('is not listed among the registry clerk’s actions, and the request is refused after the stamp too', async () => {
    const registry = await login(cast.registry);
    const listed = await registry.get<{ actions: { code: string }[] }>(`/api/v1/cases/${filed.caseFileId}/available-actions`);
    expect(listed.status, describeResponse(listed)).toBe(200);
    expect(listed.data!.actions.map((a) => a.code)).not.toContain(REMOVED);
    const other = await fileCase(await login(cast.lawyer), secret, { exhibits: 1 });
    expect((await registry.post(`/api/v1/cases/${other.caseFileId}/actions/case.registration.stamp`, {})).status).toBe(200);
    const before = await stateOf(other.caseFileId);
    const refused = await refusalOf(registry, other.caseFileId, REMOVED, { caseType: '8203' });
    expect(refused.answer, refused.described).toEqual({ status: 404, code: 'NOT_FOUND' });
    expect(refused.recorded.map((e) => e.action)).toEqual(['access.denied']);
    expect(await stateOf(other.caseFileId)).toEqual(before);
  });

  it('refuses it to the lawyer, the president and the prosecutor in the same words', async () => {
    const before = await stateOf(filed.caseFileId);
    for (const user of [cast.lawyer, cast.president, cast.prosecutor]) {
      const refused = await refusalOf(await login(user), filed.caseFileId, REMOVED, { caseType: '8203' });
      expect(refused.answer, refused.described).toEqual({ status: 404, code: 'NOT_FOUND' });
      expect(refused.recorded.map((e) => e.action)).toEqual(['access.denied']);
    }
    expect(await stateOf(filed.caseFileId)).toEqual(before);
  });

  it('recomputes no referral and tells no one on a file the old act would have referred (IR-01)', async () => {
    const referable = await fileCase(await login(cast.lawyer), secret, { exhibits: 1 });
    // As a file registered before the category became mandatory: a public-law defendant, its category empty.
    await sql(`UPDATE "CaseParty" SET "personKind" = 'PUBLIC', "publicEntityKind" = NULL WHERE "caseFileId" = $1 AND side = 'DEFENDANT'`, [referable.caseFileId]);
    const before = await stateOf(referable.caseFileId);
    expect(before.referrals).toBe(0);
    const prosecutorNotices = () => count(`SELECT count(*) FROM "Notification" WHERE "userId" = $1`, [cast.prosecutor.id]);
    const noticed = await prosecutorNotices();
    const { result, events } = await capturingEvents(() =>
      login(cast.registry).then((registry) => registry.post(`/api/v1/cases/${referable.caseFileId}/actions/${REMOVED}`, { caseType: '8203' })),
    );
    expect(result.status, describeResponse(result)).toBe(404);
    expect(events.map((e) => e.action)).not.toContain('case.registration.reclassified');
    expect(events.map((e) => e.action)).not.toContain('case.referrals.reviewed');
    expect(await stateOf(referable.caseFileId)).toEqual(before);
    expect(await prosecutorNotices()).toBe(noticed);
  });
});

describe('a classification corrected before decision 115 still reads on the file', () => {
  it('shows the old event on the timeline with its label and basis, renders its notifications, and the chain verifies', async () => {
    const old = await fileCase(await login(cast.lawyer), secret, { exhibits: 1 });
    const file = await one<{ number: number; code: number; year: number }>(`SELECT number, code, year FROM "CaseFile" WHERE id = $1`, [old.caseFileId]);
    const number = `${String(file.number)}/${String(file.code)}/${String(file.year)}`;
    // What the act wrote when it existed: its event with the basis of art. 628, and its two notifications.
    await eventTransaction(async (tx) => {
      await appendEvent(tx, {
        action: 'case.registration.reclassified',
        details: { caseFileId: old.caseFileId, fromCode: 8201, toCode: file.code },
        caseFileId: old.caseFileId,
        actor: { userId: cast.registry.id, roleAssignmentId: cast.registry.roleAssignmentId, role: 'CLERK_REGISTRATION', viaDemoSwitch: false },
        legalBasis: { kind: 'LAW', law: '58.25', articles: [628] },
      });
      await createNotification(tx, {
        userId: cast.lawyer.id,
        kind: 'INFORMATION',
        templateKey: 'notifications.case.reclassified',
        params: { number, code: file.code },
        targetPath: `/cases/${old.caseFileId}`,
        caseFileId: old.caseFileId,
      });
      await createNotification(tx, {
        userId: cast.prosecutor.id,
        kind: 'INFORMATION',
        templateKey: 'notifications.case.referred-reclassified',
        params: { number },
        targetPath: `/cases/${old.caseFileId}`,
        caseFileId: old.caseFileId,
      });
    });

    // The timeline, for the lawyer and for the registry: the line, its label, its article.
    for (const user of [cast.lawyer, cast.registry]) {
      const snapshot = await caseSnapshot(old.caseFileId, new Date());
      if (!snapshot) throw new Error('no snapshot');
      const view = await caseView(old.caseFileId, await subjectOf(user), snapshot);
      const line = view?.timeline.find((e) => e.action === 'case.registration.reclassified');
      expect(line, user.id).toBeDefined();
      expect(line?.articles).toEqual([628]);
    }
    // Its label is its own, not the key and not the label of an unknown event.
    const key = 'case.timeline.event.case.registration.reclassified';
    expect(translate('ar', key)).not.toBe(key);
    expect(translate('ar', key)).not.toBe(translate('ar', 'case.timeline.event.other'));

    // The notifications, on the file's tab and on «الإشعارات»: their text, never a key or a placeholder.
    const t = (k: string, params?: Readonly<Record<string, string | number>>) => translate('ar', k, params);
    const snapshot = await caseSnapshot(old.caseFileId, new Date());
    const lawyerView = await caseView(old.caseFileId, await subjectOf(cast.lawyer), snapshot!);
    const told = lawyerView?.notifications.rows.find((n) => n.templateKey === 'notifications.case.reclassified');
    expect(told).toBeDefined();
    const toldText = notificationText(t, told!.templateKey, told!.params);
    expect(toldText).not.toContain('notifications.');
    expect(toldText).not.toMatch(/[{}]/);
    expect(toldText).toContain(number);
    const referred = (await notificationPage(cast.prosecutor.id, 1)).rows.find((n) => n.templateKey === 'notifications.case.referred-reclassified');
    expect(referred).toBeDefined();
    const referredText = notificationText(t, referred!.templateKey, referred!.params);
    expect(referredText).not.toContain('notifications.');
    expect(referredText).not.toMatch(/[{}]/);
    expect(referredText).toContain(number);

    const report = await verifyEventChain({ full: true });
    expect(report.result.ok, JSON.stringify(report.result)).toBe(true);
  }, 120_000);
});
