// Phase 3, lot 7, written before the code: the litigant's space (art. 627; conception, line 399; map rows
// ت-283 and ت-284; decision 120; questions 101 and 102).
//   - a confirmation code of six digits verifies the account's e-mail and phone: sent through the messaging
//     interface, valid for minutes, kept as a MAC only, limited in attempts; a wrong, expired, superseded or used
//     code verifies nothing, and no code ever reaches an answer, an event or the log;
//   - «قبول التبليغ الإلكتروني» once from the account: only the litigant, after both are verified and a
//     re-authentication, with the declaration ticked; it is recorded with its instant in the account and in every
//     party linked to it that had not accepted, and a second acceptance changes neither instant;
//   - «تغيير العنوان أو الهاتف»: after a re-authentication, a code sent to the new value; nothing changes before
//     it is confirmed; another account's e-mail is refused; the change supersedes the platform address of the
//     linked parties, issues a receipt with its instant and informs the former value.
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { SECURITY_POLICY } from '@mahkama/core';
import { clock } from '@/server/clock';
import { codesIn, login, reauthenticate } from '../helpers/auth';
import { caseScenario, type CaseScenario } from '../helpers/cases';
import { capturingEvents, count, one, sql } from '../helpers/db';
import { createUser, newEmail, type TestUser } from '../helpers/factories';
import { describeResponse, type ApiResponse, type Client } from '../helpers/http';
import { forgetAppClockCache, useFreshDatabase } from '../helpers/reset';
import { trackSensitive } from '../helpers/sensitive';

useFreshDatabase();

let scenario!: CaseScenario;

function expectOk(res: ApiResponse): void {
  expect(res.status, describeResponse(res)).toBe(200);
}
function expectStatusCode(res: ApiResponse, status: number, code: string): void {
  expect({ status: res.status, code: res.code }, describeResponse(res)).toEqual({ status, code });
}

type Channel = 'EMAIL' | 'PHONE';
const sendVerify = (c: Client, channel: Channel) => c.post('/api/v1/account/contact/verify', { channel });
const confirmVerify = (c: Client, channel: Channel, code: string) => c.post('/api/v1/account/contact/verify/confirm', { channel, code });
const sendChange = (c: Client, channel: Channel, value: string) => c.post('/api/v1/account/contact/change', { channel, value });
const confirmChange = (c: Client, channel: Channel, code: string) => c.post('/api/v1/account/contact/change/confirm', { channel, code });
const accept = (c: Client, body: Record<string, unknown> = { accept: true }) => c.post('/api/v1/account/e-service', body);

/** The newest code sent to the address given (an e-mail or a phone), after `since`. */
async function codeSentTo(address: string, since: Date): Promise<string> {
  const rows = await sql<{ body: string }>(
    `SELECT body FROM "OutboundMessage" WHERE "recipientAddress" = $1 AND "createdAt" >= $2 ORDER BY "createdAt" DESC`,
    [address, since],
  );
  const code = rows.map((r) => codesIn(r.body)).find((c) => c.length === 1)?.[0];
  if (!code) throw new Error(`no code sent (${String(rows.length)} messages)`);
  trackSensitive('code', code);
  return code;
}
const wrong = (code: string) => String((Number(code) + 1) % 1_000_000).padStart(6, '0');

async function advance(ms: number): Promise<void> {
  await sql(`UPDATE "PlatformClock" SET "offsetSeconds" = "offsetSeconds" + $1, "updatedAt" = now() WHERE id = 1`, [Math.round(ms / 1000)]);
  await forgetAppClockCache();
  await clock.refresh();
}

const account = (id: string) =>
  one<{ email: string; phone: string; emailVerifiedAt: Date | null; phoneVerifiedAt: Date | null; eServiceAcceptedAt: Date | null }>(
    `SELECT email, phone, "emailVerifiedAt", "phoneVerifiedAt", "eServiceAcceptedAt" FROM "User" WHERE id = $1`,
    [id],
  );

/** A natural defendant of the scenario's file, without counsel, linked to the litigant's account. */
async function linkedParty(litigant: TestUser, accepted: Date | null = null): Promise<string> {
  const id = randomUUID();
  await sql(
    `INSERT INTO "CaseParty" (id, "caseFileId", side, "personKind", "displayName", "litigantUserId", "eServiceAcceptedAt", position)
     VALUES ($1, $2, 'DEFENDANT', 'NATURAL', 'السيد ميم', $3, $4, 9)`,
    [id, scenario.caseFileId, litigant.id, accepted],
  );
  await sql(
    `INSERT INTO "PartyAddress" (id, "partyId", kind, value, source, "validFrom") VALUES ($1, $2, 'ELECTRONIC', $3, 'PLATFORM', now())`,
    [randomUUID(), id, litigant.email],
  );
  return id;
}

async function verified(user: TestUser, client: Client): Promise<void> {
  for (const channel of ['EMAIL', 'PHONE'] as const) {
    const since = clock.now();
    expectOk(await sendVerify(client, channel));
    expectOk(await confirmVerify(client, channel, await codeSentTo(channel === 'EMAIL' ? user.email : user.phone, since)));
  }
}

async function litigant(): Promise<{ user: TestUser; client: Client }> {
  const user = await createUser({ roles: ['LITIGANT'], label: 'litigant' });
  return { user, client: await login(user) };
}

beforeAll(async () => {
  scenario = await caseScenario();
}, 120_000);

describe('the confirmation code verifies the e-mail and the phone (map row ت-284)', () => {
  it('a right code verifies its channel, and the code reaches neither the answer nor an event', async () => {
    const { user, client } = await litigant();
    const since = clock.now();
    const { result, events } = await capturingEvents(async () => {
      const sent = await sendVerify(client, 'PHONE');
      expectOk(sent);
      const code = await codeSentTo(user.phone, since);
      expect(sent.text).not.toContain(code);
      const confirmed = await confirmVerify(client, 'PHONE', code);
      expectOk(confirmed);
      return code;
    });
    expect(JSON.stringify(events)).not.toContain(result);
    expect(events.map((e) => e.action)).toContain('account.contact.verified');
    const row = await account(user.id);
    expect(row.phoneVerifiedAt).not.toBeNull();
    expect(row.emailVerifiedAt).toBeNull();
  });

  it('a wrong code verifies nothing, and after the allowed attempts the right one no longer does', async () => {
    const { user, client } = await litigant();
    const since = clock.now();
    expectOk(await sendVerify(client, 'EMAIL'));
    const code = await codeSentTo(user.email, since);
    for (let i = 0; i < SECURITY_POLICY.contactVerification.maxAttempts; i += 1) {
      expectStatusCode(await confirmVerify(client, 'EMAIL', wrong(code)), 422, 'CONTACT_CODE_INVALID');
    }
    expectStatusCode(await confirmVerify(client, 'EMAIL', code), 422, 'CONTACT_CODE_INVALID');
    expect((await account(user.id)).emailVerifiedAt).toBeNull();
  });

  it('a code used, superseded by a newer one, or expired verifies nothing', async () => {
    const { user, client } = await litigant();
    let since = clock.now();
    expectOk(await sendVerify(client, 'EMAIL'));
    const first = await codeSentTo(user.email, since);
    since = clock.now();
    expectOk(await sendVerify(client, 'EMAIL'));
    const second = await codeSentTo(user.email, since);
    if (first !== second) expectStatusCode(await confirmVerify(client, 'EMAIL', first), 422, 'CONTACT_CODE_INVALID');
    expect((await account(user.id)).emailVerifiedAt).toBeNull();
    expectOk(await confirmVerify(client, 'EMAIL', second));
    expectStatusCode(await confirmVerify(client, 'EMAIL', second), 422, 'CONTACT_CODE_INVALID');

    since = clock.now();
    expectOk(await sendVerify(client, 'PHONE'));
    const late = await codeSentTo(user.phone, since);
    await advance(SECURITY_POLICY.contactVerification.ttlMs + 60_000);
    expectStatusCode(await confirmVerify(client, 'PHONE', late), 422, 'CONTACT_CODE_INVALID');
    expect((await account(user.id)).phoneVerifiedAt).toBeNull();
  });

  it('no one but the litigant verifies the contact details of his account', async () => {
    const lawyer = await login(scenario.users.plaintiffLawyer);
    expectStatusCode(await sendVerify(lawyer, 'EMAIL'), 403, 'FORBIDDEN');
  });
});

describe('a flood of wrong codes (review of lot 7, R7-3)', () => {
  it('records no refusal and writes nothing once the attempts of the code are spent', async () => {
    const { user, client } = await litigant();
    const since = clock.now();
    expectOk(await sendVerify(client, 'EMAIL'));
    const code = await codeSentTo(user.email, since);
    for (let i = 0; i < SECURITY_POLICY.contactVerification.maxAttempts + 10; i += 1) {
      expectStatusCode(await confirmVerify(client, 'EMAIL', wrong(code)), 422, 'CONTACT_CODE_INVALID');
    }
    const refused = await count(`SELECT count(*) FROM "Event" WHERE action = 'account.contact.code-refused' AND details->>'userId' = $1`, [user.id]);
    expect(refused).toBe(SECURITY_POLICY.contactVerification.maxAttempts);
    expect((await one<{ attempts: number }>(`SELECT attempts FROM "ContactVerification" WHERE "userId" = $1`, [user.id])).attempts).toBe(SECURITY_POLICY.contactVerification.maxAttempts);
  });
});

describe('a change of contact ends the other sessions of the account (review of lot 7, R7-2)', () => {
  it('revokes every other live session, and keeps the one that made the change', async () => {
    const { user, client } = await litigant();
    const other = await login(user);
    expectOk(await reauthenticate(client, user.password!));
    const target = `+2126${String(Date.now()).slice(-8)}`;
    trackSensitive('phone', target);
    const since = clock.now();
    expectOk(await sendChange(client, 'PHONE', target));
    expectOk(await confirmChange(client, 'PHONE', await codeSentTo(target, since)));
    expectStatusCode(await other.get('/api/v1/notifications'), 401, 'SESSION_REQUIRED');
    expectOk(await client.get('/api/v1/notifications'));
  });
});

describe('«قبول التبليغ الإلكتروني» from the account (art. 627; map row ت-283)', () => {
  it('is refused before both channels are verified, and writes nothing', async () => {
    const { user, client } = await litigant();
    const party = await linkedParty(user);
    expectOk(await reauthenticate(client, user.password!));
    const before = await count(`SELECT count(*) FROM "Event" WHERE action = 'litigant.e-service.accepted'`);
    expectStatusCode(await accept(client), 409, 'CONTACT_NOT_VERIFIED');
    expect((await account(user.id)).eServiceAcceptedAt).toBeNull();
    expect((await one<{ at: Date | null }>(`SELECT "eServiceAcceptedAt" AS at FROM "CaseParty" WHERE id = $1`, [party])).at).toBeNull();
    expect(await count(`SELECT count(*) FROM "Event" WHERE action = 'litigant.e-service.accepted'`)).toBe(before);
  });

  it('is refused without a re-authentication, or without the declaration ticked', async () => {
    const { user, client } = await litigant();
    await verified(user, client);
    expectStatusCode(await accept(client), 403, 'REAUTH_REQUIRED');
    expectOk(await reauthenticate(client, user.password!));
    expectStatusCode(await accept(client, { accept: false }), 422, 'DECLARATION_REQUIRED');
    expectStatusCode(await accept(client, {}), 422, 'INVALID_INPUT');
    expect((await account(user.id)).eServiceAcceptedAt).toBeNull();
  });

  it('is refused to whoever is not a litigant', async () => {
    const lawyer = await login(scenario.users.defenseLawyer);
    expectStatusCode(await accept(lawyer), 403, 'FORBIDDEN');
  });

  it('is recorded once in the account and in each linked party that had not accepted', async () => {
    const { user, client } = await litigant();
    const open = await linkedParty(user);
    const earlier = new Date(clock.now().getTime() - 86_400_000);
    const already = await linkedParty(user, earlier);
    await verified(user, client);
    expectOk(await reauthenticate(client, user.password!));
    const { events } = await capturingEvents(async () => {
      expectOk(await accept(client));
    });
    const event = events.find((e) => e.action === 'litigant.e-service.accepted');
    expect(event).toBeDefined();
    expect(JSON.stringify(event)).not.toContain(user.email);
    const first = (await account(user.id)).eServiceAcceptedAt;
    expect(first).not.toBeNull();
    const parties = await sql<{ id: string; at: Date }>(`SELECT id, "eServiceAcceptedAt" AS at FROM "CaseParty" WHERE id = ANY($1::uuid[])`, [[open, already]]);
    expect(parties.find((p) => p.id === open)?.at.getTime()).toBe(first?.getTime());
    expect(parties.find((p) => p.id === already)?.at.getTime()).toBe(earlier.getTime());

    expectStatusCode(await accept(client), 409, 'E_SERVICE_ALREADY_ACCEPTED');
    expect((await account(user.id)).eServiceAcceptedAt?.getTime()).toBe(first!.getTime());
  });
});

describe('«تغيير العنوان أو الهاتف» (art. 627, paragraph 2)', () => {
  it('asks a re-authentication before a code is sent', async () => {
    const { client } = await litigant();
    expectStatusCode(await sendChange(client, 'EMAIL', newEmail('new')), 403, 'REAUTH_REQUIRED');
  });

  it('changes nothing until the code sent to the new value is confirmed', async () => {
    const { user, client } = await litigant();
    expectOk(await reauthenticate(client, user.password!));
    const target = newEmail('moved');
    const since = clock.now();
    expectOk(await sendChange(client, 'EMAIL', target));
    const code = await codeSentTo(target, since);
    expectStatusCode(await confirmChange(client, 'EMAIL', wrong(code)), 422, 'CONTACT_CODE_INVALID');
    expect((await account(user.id)).email).toBe(user.email);
  });

  it("refuses another account's e-mail", async () => {
    const { user, client } = await litigant();
    const other = await createUser({ roles: ['LITIGANT'], label: 'other' });
    expectOk(await reauthenticate(client, user.password!));
    const since = clock.now();
    expectOk(await sendChange(client, 'EMAIL', other.email));
    expectStatusCode(await confirmChange(client, 'EMAIL', await codeSentTo(other.email, since)), 409, 'EMAIL_TAKEN');
    expect((await account(user.id)).email).toBe(user.email);
  });

  it('supersedes the platform address of the linked parties, issues a receipt and informs the former address', async () => {
    const { user, client } = await litigant();
    const party = await linkedParty(user);
    expectOk(await reauthenticate(client, user.password!));
    const target = newEmail('changed');
    const since = clock.now();
    expectOk(await sendChange(client, 'EMAIL', target));
    const res = await confirmChange(client, 'EMAIL', await codeSentTo(target, since));
    expectOk(res);
    expect((res.data as { receipt: { changedAt: string } }).receipt.changedAt).toBeTruthy();
    const row = await account(user.id);
    expect(row.email).toBe(target);
    expect(row.emailVerifiedAt).not.toBeNull();
    const addresses = await sql<{ value: string; supersededAt: Date | null }>(
      `SELECT value, "supersededAt" FROM "PartyAddress" WHERE "partyId" = $1 AND kind = 'ELECTRONIC' ORDER BY "validFrom"`,
      [party],
    );
    expect(addresses.filter((a) => a.supersededAt === null).map((a) => a.value)).toEqual([target]);
    expect(addresses.find((a) => a.value === user.email)?.supersededAt).not.toBeNull();
    expect(await count(`SELECT count(*) FROM "OutboundMessage" WHERE "recipientAddress" = $1 AND "createdAt" >= $2`, [user.email, since])).toBeGreaterThan(0);
    expect(await count(`SELECT count(*) FROM "Notification" WHERE "userId" = $1 AND "templateKey" = 'notifications.contactChanged'`, [user.id])).toBe(1);
  });
});
