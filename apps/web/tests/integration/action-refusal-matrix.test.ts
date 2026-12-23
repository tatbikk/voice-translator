// Review P1-S-15, and independent review IR-21: every procedural action of the
// declarative table is requested directly, through the route a browser would
// use, by every member of a file's cast and by people unrelated to it, in five
// states of the file (stations 2 to 4, and the deliberation). What each member
// may do is written out below by hand, from the interface book, not read from
// the route that lists it: a table that grants more than it should makes the
// list differ from this one, and the test fails instead of shrinking in silence.
// Whatever a member may not do is refused (acceptance criterion 3 of Phase 1:
// «ورفض الخادم كل إجراء خارجها ولو طلب مباشرة»): 403 for whom the file is known
// to, 404 for the others, exactly as for an unknown file; and every refusal is
// recorded. An action a member holds in one state and is refused in another is
// refused for the state alone, with its holder as the positive witness.
// The cast includes a litigant who accepted electronic service (art. 627) and
// the staff of a public administration that is a party (art. 626): the two
// spaces Phase 3 opens. The actions a member does hold are not sent: their
// execution comes with their screens.
//
// When a phase adds or moves an action, this table is changed by hand with it.
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { PROCEDURE_ACTIONS, SECURITY_POLICY } from '@mahkama/core';
import { login } from '../helpers/auth';
import { caseScenario, type CaseScenario } from '../helpers/cases';
import { eventsAfter, headSeq, sql } from '../helpers/db';
import { createCourt, createOrganization, createUser, type TestUser } from '../helpers/factories';
import type { Client } from '../helpers/http';
import { useFreshDatabase } from '../helpers/reset';

useFreshDatabase();

const STATUSES = ['REGISTERED', 'RAPPORTEUR_ASSIGNED', 'IN_NOTIFICATION', 'IN_PREPARATION', 'IN_DELIBERATION'] as const;
type Status = (typeof STATUSES)[number];

/** Who the file is known to (interface book), and who it is not: written out independently of the core. */
const RELATED = [
  'plaintiffLawyer',
  'defenseLawyer',
  'rapporteur',
  'panelPresident',
  'panelMember',
  'hearingClerk',
  'registrationClerk',
  'notificationClerk',
  'cashier',
  'chiefClerk',
  'courtPresident',
  'litigant',
  'publicAdmin',
  'adminSupervisor',
] as const;
const UNRELATED = ['otherLawyer', 'otherRapporteur', 'otherCourtClerk', 'prosecutor', 'admin', 'validator', 'bailiff', 'expert', 'otherLitigant', 'otherPublicAdmin'] as const;
type Member = (typeof RELATED)[number] | (typeof UNRELATED)[number];

/**
 * What each member of the file may do, in each state: the buttons of its interface (interface book),
 * on a file whose rapporteur is assigned, with no hearing, no envelope and no fact stored. A member
 * not named in a state may do nothing in it. The litigant has «الاطلاع على الوثائق» of its interface
 * in every state; its other buttons, and those of the public administration, come with their spaces
 * (Phase 3, lot 7).
 */
const MAY: Readonly<Record<Status, Partial<Record<(typeof RELATED)[number], readonly string[]>>>> = {
  REGISTERED: {
    // «إشعار بتغيير العنوان» (art. 627): counsel's, in every state.
    plaintiffLawyer: ['case.address.change-notice', 'case.address.elect'],
    defenseLawyer: ['case.address.change-notice', 'case.address.elect'],
    // The registry office, before the file leaves it: «تأشير», «ملاحظة إلى القاضي» («تصحيح التصنيف» removed by decision 120).
    registrationClerk: ['case.registration.note-to-judge', 'case.registration.stamp'],
    litigant: ['case.litigant.documents'],
  },
  RAPPORTEUR_ASSIGNED: {
    plaintiffLawyer: ['case.address.change-notice', 'case.address.elect'],
    defenseLawyer: ['case.address.change-notice', 'case.address.elect'],
    // Station 4: the rapporteur sets the hearing, orders defects cured (art. 77, 628), or refers the file
    // to the prosecution (art. 19, IR-13; lot 4ز).
    // «إنهاء النيابة» (decision 100; lot 4ب): from the assignment to the deliberation.
    // «أمر بصيغة القاضي» (art. 105; lot 4ك), until the deliberation; the office he names records it only while one waits.
    // Or raises, of the court's own motion, that it has no jurisdiction over the subject matter (art. 27; lot 4ز), in every state after.
    rapporteur: ['case.counsel.end', 'case.hearing.set', 'case.incompetence.raise', 'case.order.complete-fee', 'case.order.cure-defects', 'case.order.written', 'case.prosecution.refer'],
    registrationClerk: ['case.registration.note-to-judge'],
    // «تغيير القاضي المقرر» (art. 628, para. 4).
    courtPresident: ['case.rapporteur.change'],
    litigant: ['case.litigant.documents'],
  },
  IN_NOTIFICATION: {
    // Counsel briefs, exhibits and asks for time once the file is in notification.
    plaintiffLawyer: ['case.address.change-notice', 'case.address.elect', 'case.brief.file', 'case.exhibit.file', 'case.extension.request'],
    defenseLawyer: ['case.address.change-notice', 'case.address.elect', 'case.brief.file', 'case.exhibit.file', 'case.extension.request'],
    // A new hearing may be set once in notification (IR-46); the seeded file has none yet, so neither
    // new summons nor another channel (both ask a hearing set). The referral to the prosecution stays his (lot 4ز).
    // «منح أجل للتعقيب» once briefs may be filed (lot 4ج); «تبليغ المذكرة» only while one waits for its service.
    rapporteur: ['case.counsel.end', 'case.hearing.set', 'case.incompetence.raise', 'case.order.complete-fee', 'case.order.cure-defects', 'case.order.reply-deadline', 'case.order.written', 'case.prosecution.refer'],
    // «إيداع ورقي» of a brief (س63; lot 4ب), once the file is in notification.
    registrationClerk: ['case.brief.file-paper', 'case.registration.note-to-judge'],
    courtPresident: ['case.rapporteur.change'],
    litigant: ['case.litigant.documents'],
  },
  IN_PREPARATION: {
    // «طلب الإدلاء بمستند» (art. 122; lot 4ح), the lawyers' and the litigant's; the rapporteur's «الإنذار باستكمال الرسم» (art. 619)
    // since his assignment. What answers or records an order is there only while one waits for it.
    plaintiffLawyer: ['case.address.change-notice', 'case.address.elect', 'case.brief.file', 'case.exhibit.file', 'case.extension.request', 'case.production.request'],
    defenseLawyer: ['case.address.change-notice', 'case.address.elect', 'case.brief.file', 'case.exhibit.file', 'case.extension.request', 'case.production.request'],
    // The rapporteur prepares the file: orders, an inquiry. «اعتبار القضية جاهزة» only once the replies' limits ran out
    // or the case was investigated (art. 106; lot 4ج), which the seeded file is not.
    rapporteur: [
      'case.counsel.end',
      'case.hearing.set',
      'case.incompetence.raise',
      'case.investigation.order',
      'case.order.complete-fee',
      'case.order.cure-defects',
      'case.order.produce-document',
      'case.order.produce-original',
      'case.order.reply-deadline',
      'case.order.written',
      'case.prosecution.refer',
    ],
    registrationClerk: ['case.brief.file-paper', 'case.registration.note-to-judge'],
    courtPresident: ['case.rapporteur.change'],
    litigant: ['case.litigant.documents', 'case.production.request'],
  },
  IN_DELIBERATION: {
    plaintiffLawyer: ['case.address.change-notice', 'case.address.elect'],
    defenseLawyer: ['case.address.change-notice', 'case.address.elect'],
    // The panel deliberates; the rapporteur drafts. The case is reopened by the president of the composition that reserved it (art.
    // 108; lot 5ب), and none did reserve the seeded file (lot-5b.test.ts reopens one).
    rapporteur: ['case.counsel.end', 'case.deliberation.open', 'case.judgment.draft'],
    panelPresident: ['case.deliberation.open'],
    panelMember: ['case.deliberation.open'],
    litigant: ['case.litigant.documents'],
  },
};

interface Cast {
  readonly caseFileId: string;
  readonly users: Readonly<Record<Member, TestUser>>;
}

/** The file of caseScenario, with the litigant who accepted e-service, the public administration party and the court's other staff. */
async function castOf(status: Status): Promise<Cast> {
  const scenario: CaseScenario = await caseScenario({ status });
  const organizationId = await createOrganization('PUBLIC_ADMINISTRATION');
  const otherOrganizationId = await createOrganization('PUBLIC_ADMINISTRATION');
  const users = {
    ...scenario.users,
    litigant: await createUser({ roles: ['LITIGANT'], label: 'matrix-litigant' }),
    otherLitigant: await createUser({ roles: ['LITIGANT'], label: 'matrix-other-litigant' }),
    publicAdmin: await createUser({ roles: [{ role: 'PUBLIC_ADMIN_LITIGATION', organizationId }], label: 'matrix-admin-litigation' }),
    adminSupervisor: await createUser({ roles: [{ role: 'PUBLIC_ADMIN_SUPERVISOR', organizationId }], label: 'matrix-admin-supervisor' }),
    otherPublicAdmin: await createUser({ roles: [{ role: 'PUBLIC_ADMIN_LITIGATION', organizationId: otherOrganizationId }], label: 'matrix-other-admin' }),
    courtPresident: await createUser({ roles: ['COURT_PRESIDENT'], label: 'matrix-president' }),
    notificationClerk: await createUser({ roles: ['CLERK_NOTIFICATION'], label: 'matrix-notification' }),
    cashier: await createUser({ roles: ['CLERK_CASHIER'], label: 'matrix-cashier' }),
    chiefClerk: await createUser({ roles: ['CHIEF_CLERK'], label: 'matrix-chief-clerk' }),
  };
  await sql(`UPDATE "CaseParty" SET "litigantUserId" = $2, "eServiceAcceptedAt" = now(), facts = array_append(facts, 'E_SERVICE_ACCEPTED') WHERE id = $1`, [
    scenario.plaintiffPartyId,
    users.litigant.id,
  ]);
  await sql(
    `INSERT INTO "CaseParty" (id, "caseFileId", side, "personKind", "displayName", position, "organizationId")
     VALUES ($1, $2, 'GUARANTOR', 'PUBLIC', 'الإدارة النموذجية', 3, $3)`,
    [randomUUID(), scenario.caseFileId, organizationId],
  );
  // The staff member of the litigation service reaches the file through his unit, to which the file is allocated (lot 7,
  // question 103); the supervisor reaches every file of the organisation.
  const unitId = randomUUID();
  await sql(`INSERT INTO "OrganizationUnit" (id, "organizationId", name, kind, "createdByUserId", "createdAt") VALUES ($1, $2, 'المصلحة القانونية', 'LEGAL_SERVICE', $3, now())`, [
    unitId,
    organizationId,
    users.adminSupervisor.id,
  ]);
  await sql(`UPDATE "RoleAssignment" SET "organizationUnitId" = $2 WHERE id = $1`, [users.publicAdmin.roleAssignmentId, unitId]);
  await sql(
    `INSERT INTO "OrganizationCaseAllocation" (id, "organizationId", "caseFileId", "unitId", "allocatedByUserId", "allocatedAt") VALUES ($1, $2, $3, $4, $5, now())`,
    [randomUUID(), organizationId, scenario.caseFileId, unitId, users.adminSupervisor.id],
  );
  return { caseFileId: scenario.caseFileId, users };
}

// Each refusal is recorded individually up to a budget per session and minute:
// a new session is opened before it is reached.
const PER_SESSION = Math.min(50, SECURITY_POLICY.refusals.authenticatedPerSession.max - 5);

/** Sends every action but those the member may do; returns the answers that differ from the expected refusal. */
async function refuseAllBut(user: TestUser, caseFileId: string, may: ReadonlySet<string>, related: boolean): Promise<{ wrong: string[]; sent: number }> {
  let client: Client = await login(user);
  const wrong: string[] = [];
  let inSession = 0;
  let sent = 0;
  for (const action of PROCEDURE_ACTIONS.filter((a) => !may.has(a.code))) {
    if (inSession === PER_SESSION) {
      client = await login(user);
      inSession = 0;
    }
    const res = await client.post(`/api/v1/cases/${caseFileId}/actions/${action.code}`, {});
    inSession += 1;
    sent += 1;
    // An action on another kind of resource (an envelope, a new filing) is unknown on a file.
    const expected = related && action.resource === 'case' ? { status: 403, code: 'FORBIDDEN' } : { status: 404, code: 'NOT_FOUND' };
    if (res.status !== expected.status || res.code !== expected.code) wrong.push(`${action.code}: ${String(res.status)} ${String(res.code)}`);
  }
  return { wrong, sent };
}

describe('the hand-written table of what each member may do (IR-21)', () => {
  it('names only actions of the declarative table, on a file', () => {
    const codes = new Map(PROCEDURE_ACTIONS.map((a) => [a.code, a.resource]));
    for (const [status, row] of Object.entries(MAY)) {
      for (const [member, actions] of Object.entries(row)) {
        for (const code of actions) expect(codes.get(code), `${status} ${member} ${code}`).toBe('case');
      }
    }
  });

  it('holds actions refused for the state alone: each held by a member in one state, refused to that member’s role in another', () => {
    const witnesses: string[] = [];
    for (const member of RELATED) {
      const held = new Set(STATUSES.flatMap((s) => MAY[s][member] ?? []));
      for (const code of held) {
        const refusedIn = STATUSES.filter((s) => !(MAY[s][member] ?? []).includes(code));
        if (refusedIn.length > 0) witnesses.push(`${member} ${code}`);
      }
    }
    // Among them «تأشير» once the file left the registry, «تعيين الجلسة» once set, «منح أجل للتعقيب» once the file is ready
    // (lot 4ج: «اعتبار القضية جاهزة» is held in no seeded state, its condition being the replies' limits run out), «فضاء المداولة» before the case is reserved. «إعادة إلى المناقشة» is held
    // in no seeded state either since lot 5ب: lot-5b.test.ts refuses it by the state.
    expect(witnesses).toEqual(expect.arrayContaining(['registrationClerk case.registration.stamp', 'rapporteur case.hearing.set', 'rapporteur case.order.reply-deadline', 'panelPresident case.deliberation.open']));
  });
});

for (const status of STATUSES) {
  describe(`every procedural action requested directly, on a file ${status}`, () => {
    let cast: Cast;
    beforeAll(async () => {
      cast = await castOf(status);
    }, 120_000);

    for (const member of RELATED) {
      it(`${member}: lists exactly what the hand-written table lets it do, and is refused 403 for every other action, each refusal recorded`, async () => {
        const user = cast.users[member];
        const may = new Set(MAY[status][member] ?? []);
        const list = await (await login(user)).get(`/api/v1/cases/${cast.caseFileId}/available-actions`);
        expect(list.status, 'the file is known to its cast').toBe(200);
        const listed = (list.data as { actions: { code: string }[] }).actions.map((a) => a.code).sort();
        expect(listed, 'the action list, against the hand-written table').toEqual([...may].sort());

        const since = await headSeq();
        const { wrong, sent } = await refuseAllBut(user, cast.caseFileId, may, true);
        expect(wrong, 'answers that differ from the expected refusal').toEqual([]);
        expect(sent + may.size, 'every action of the table is either held or sent').toBe(PROCEDURE_ACTIONS.length);
        const denied = (await eventsAfter(since, 'access.denied')).filter((e) => e.actorUserId === user.id && e.details.target === 'cases.action');
        expect(denied, 'one access.denied event per refusal').toHaveLength(sent);
        expect(denied.every((e) => e.details.step === 'AUTHZ')).toBe(true);
      }, 180_000);
    }

    // The file is unknown to the others whatever its state: they are tried in one state.
    if (status === 'IN_PREPARATION') {
      for (const member of UNRELATED) {
        it(`${member}: the file is unknown to it, and every action is refused 404, each refusal recorded`, async () => {
          const user = cast.users[member];
          const list = await (await login(user)).get(`/api/v1/cases/${cast.caseFileId}/available-actions`);
          expect(list.status).toBe(404);
          const since = await headSeq();
          const { wrong, sent } = await refuseAllBut(user, cast.caseFileId, new Set(), false);
          expect(wrong, 'answers that differ from the expected refusal').toEqual([]);
          expect(sent).toBe(PROCEDURE_ACTIONS.length);
          const denied = (await eventsAfter(since, 'access.denied')).filter((e) => e.actorUserId === user.id && e.details.target === 'cases.action');
          expect(denied).toHaveLength(sent);
        }, 180_000);
      }
    }
  });
}

// Phase 3, شطر 5أ: «تنفيذ» (case.envelopes.dispatch) is the notification office's of the file's court once an
// envelope is ready (ENVELOPES_READY, read from the envelopes), the file still «معين مقرره» for a warning
// (decision 127). The seeded files above have none; here one is ready, and the table is the same for every
// other member, the notification clerk holding «تنفيذ» alone. A notification clerk of another court meets a
// file that does not exist.
const WITH_READY: readonly Status[] = ['RAPPORTEUR_ASSIGNED', 'IN_NOTIFICATION', 'IN_PREPARATION'];
for (const status of WITH_READY) {
  describe(`with an envelope ready, on a file ${status} (شطر 5أ)`, () => {
    let cast: Cast;
    let otherNotificationClerk: TestUser;
    beforeAll(async () => {
      cast = await castOf(status);
      const party = (await sql<{ id: string }>(`SELECT id FROM "CaseParty" WHERE "caseFileId" = $1 AND side = 'DEFENDANT'`, [cast.caseFileId]))[0];
      await sql(`INSERT INTO "Envelope" (id, "caseFileId", "partyId", purpose, channel, status, "fixedDays", "createdAt") VALUES ($1, $2, $3, 'CURE_DEFECTS', 'BAILIFF', 'READY', 10, now())`, [
        randomUUID(),
        cast.caseFileId,
        party?.id,
      ]);
      otherNotificationClerk = await createUser({ roles: [{ role: 'CLERK_NOTIFICATION', courtId: (await createCourt()).id }], label: 'matrix-other-notification' });
    }, 120_000);

    it('the notification clerk of the court lists «تنفيذ» alone, and is refused 403 for every other action', async () => {
      const user = cast.users.notificationClerk;
      const list = await (await login(user)).get(`/api/v1/cases/${cast.caseFileId}/available-actions`);
      expect((list.data as { actions: { code: string }[] }).actions.map((a) => a.code)).toEqual(['case.envelopes.dispatch']);
      const { wrong } = await refuseAllBut(user, cast.caseFileId, new Set(['case.envelopes.dispatch']), true);
      expect(wrong).toEqual([]);
    }, 180_000);

    it('every other member of the file lists what the hand-written table lets it do, and is refused 403 «تنفيذ»', async () => {
      for (const member of RELATED.filter((m) => m !== 'notificationClerk')) {
        const user = cast.users[member];
        const client = await login(user);
        const list = await client.get(`/api/v1/cases/${cast.caseFileId}/available-actions`);
        const listed = (list.data as { actions: { code: string }[] }).actions.map((a) => a.code).sort();
        expect(listed, member).toEqual([...(MAY[status][member] ?? [])].sort());
        const res = await client.post(`/api/v1/cases/${cast.caseFileId}/actions/case.envelopes.dispatch`, {});
        expect([res.status, res.code], member).toEqual([403, 'FORBIDDEN']);
      }
    }, 180_000);

    it('a notification clerk of another court meets a file that does not exist', async () => {
      const client = await login(otherNotificationClerk);
      expect((await client.get(`/api/v1/cases/${cast.caseFileId}/available-actions`)).status).toBe(404);
      const res = await client.post(`/api/v1/cases/${cast.caseFileId}/actions/case.envelopes.dispatch`, {});
      expect([res.status, res.code]).toEqual([404, 'NOT_FOUND']);
    }, 60_000);
  });
}
