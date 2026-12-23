// Fills the demo case files (Phase 1): parties, counsel, claims, the court fee,
// the documents the platform generates (with the demo line on every page), the
// signature circles, the services and the running time limits, computed by the
// engine from the dated rule tables. Each file is filled once: a file that
// already has parties is left as it is, but for what its parties lack from a
// later phase (completeDemoParties). Every effect is written in the event
// log, and the history of a file is recorded as transitions of the procedure.
import { randomUUID } from 'node:crypto';
import {
  PROCEDURE_ACTIONS,
  addressWithinDistrict,
  assessCourtFee,
  computeTimeLimit,
  formatMoroccoDate,
  formatMoroccoTime,
  lawArticles,
  moroccoDay,
  type RoleCode,
} from '@mahkama/core';
import { clock } from '@/server/clock';
import { getDb } from '@/server/db';
import { asJson } from '@/server/json';
import { appendEvent, appendStandaloneEvent, eventTransaction } from '@/server/events/append';
import { storeDocument } from '@/server/documents/service';
import { DocumentGenerationError, generatePdf, type GenerateInput, type TemplateName } from '@/server/documents/generate';
import { openSignatureCircle, setSigningSecret, signDocument } from '@/server/signature/service';
import { paidAmountUncertain } from '@/server/payments/uncertainty';
import { districtRules, feeSchedule, holidayCalendar, timeLimitRules } from '@/server/rules/store';
import { lawArticlesText } from '@/i18n/legal-basis';
import { translator } from '@/i18n/translate';
import { DEMO_CASE_CONTENT, DEMO_TEXTS, LEGACY_DEMO_CASE_TYPES, type DemoCaseContent } from './seed-data/cases';
import { DEMO_INVESTIGATION } from './seed-data/investigations';
import { demoEmail, type DemoCourtKey, type DemoPanelKey } from './seed-data/accounts';

const DAY = 86_400_000;
const t = translator('ar');

export interface SeedCaseContext {
  readonly courtIds: Record<DemoCourtKey, string>;
  readonly panelIds: Record<DemoPanelKey, string>;
  readonly signingSecret: string;
}

interface Party {
  readonly id: string;
  readonly key: string;
  readonly name: string;
}

async function userId(key: string): Promise<string> {
  const user = await getDb().user.findUnique({ where: { email: demoEmail(key) }, select: { id: true } });
  if (!user) throw new Error(`demo user missing: ${key}`);
  return user.id;
}

async function signer(key: string, role: RoleCode, panelId: string | null = null): Promise<{ userId: string; roleAssignmentId: string; name: string; role: RoleCode }> {
  const user = await getDb().user.findUnique({ where: { email: demoEmail(key) }, select: { id: true, fullName: true } });
  if (!user) throw new Error(`demo user missing: ${key}`);
  const assignment = await getDb().roleAssignment.findFirst({
    where: { userId: user.id, role, revokedAt: null, ...(panelId ? { panelId } : {}) },
    select: { id: true },
  });
  if (!assignment) throw new Error(`demo role missing: ${key} ${role}`);
  return { userId: user.id, roleAssignmentId: assignment.id, name: user.fullName, role };
}

function articlesOf(action: string): number[] {
  const rule = PROCEDURE_ACTIONS.find((a) => a.code === action);
  if (!rule) throw new Error(`unknown procedure action: ${action}`);
  return [...rule.articles];
}

/** «المادة …»، «المادتين … و…» or «المواد … و… و…», after «بناء على» in the order (review P1-L-38). */
function basisText(action: string): string {
  return lawArticlesText(t, articlesOf(action));
}

/** A small, valid PDF standing for a document deposited by a party (fictitious content). */
export function depositedPdf(label: string): Uint8Array {
  const text = `DEMO - ${label}`.replace(/[()\\]/g, '');
  const stream = `BT /F1 14 Tf 72 760 Td (${text}) Tj ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${String(stream.length)} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let body = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((o, i) => {
    offsets.push(body.length);
    body += `${String(i + 1)} 0 obj\n${o}\nendobj\n`;
  });
  const xref = body.length;
  body += `xref\n0 ${String(objects.length + 1)}\n0000000000 65535 f \n`;
  for (const off of offsets) body += `${String(off).padStart(10, '0')} 00000 n \n`;
  body += `trailer\n<< /Size ${String(objects.length + 1)} /Root 1 0 R >>\nstartxref\n${String(xref)}\n%%EOF\n`;
  return new TextEncoder().encode(body);
}

interface FileRow {
  readonly id: string;
  readonly number: number;
  readonly code: number;
  readonly year: number;
  readonly nationalRef: string;
  readonly courtName: string;
  readonly panelName: string;
}

async function generated(
  file: FileRow,
  template: TemplateName,
  title: string,
  data: GenerateInput['data'],
  signers: readonly { name: string; role: RoleCode }[],
  visibility: 'CASE' | 'PANEL',
  docType: string,
): Promise<string | null> {
  const now = clock.now();
  const input: GenerateInput = {
    template,
    header: {
      logoSlot: t('documents.logoSlot'),
      headerLines: [file.courtName, t('documents.registry')],
      title,
      caseNumberLabel: t('documents.caseNumber'),
      caseNumber: `${String(file.number)}/${String(file.code)}/${String(file.year)}`,
      nationalRefLabel: t('documents.nationalRef'),
      nationalRef: file.nationalRef,
      dateLabel: t('documents.date'),
      date: formatMoroccoDate(now),
    },
    data,
    signatures: signers.map((s) => ({ role: t(`roles.${s.role}`), name: s.name, stamp: null, when: null, pendingText: t('documents.notSigned') })),
    environmentLine: t('documents.environmentLine'),
    pageLabel: t('documents.pageLabel'),
  };
  let bytes: Uint8Array;
  try {
    bytes = await generatePdf(input);
  } catch (error) {
    // Without a browser the file is still seeded, without its generated documents.
    if (error instanceof DocumentGenerationError) {
      await appendStandaloneEvent({ action: 'document.generation.failed', details: { template, errorClass: error.stage }, caseFileId: file.id });
      return null;
    }
    throw error;
  }
  const doc = await storeDocument({
    caseFileId: file.id,
    bytes,
    mediaType: 'application/pdf',
    docType,
    title,
    visibility,
    channel: 'ELECTRONIC',
    declaredNature: null,
    generated: true,
    simulated: true,
    depositedByUserId: null,
    depositedByPartyId: null,
  });
  return doc.id;
}

/** Opens the circle and has the first `signed` signers sign, in order. */
async function circle(
  documentId: string,
  purpose: string,
  signers: readonly { userId: string; roleAssignmentId: string }[],
  signed: number,
  secret: string,
): Promise<string> {
  const { id } = await openSignatureCircle({ documentId, purpose, signers });
  for (const s of signers.slice(0, signed)) {
    const result = await signDocument({ ...s, circleId: id, secret });
    if (!result.ok) throw new Error(`demo signature refused: ${result.reason}`);
  }
  return id;
}

async function transitions(caseFileId: string, steps: readonly [action: string, from: string, to: string][]): Promise<void> {
  for (const [action, fromStatus, toStatus] of steps) {
    await appendStandaloneEvent({
      action: 'case.transition.recorded',
      details: { action, fromStatus, toStatus },
      caseFileId,
      legalBasis: lawArticles(...articlesOf(action)),
    });
  }
}

// As the single applier computes a limit (decision 73, review IR-27): the time-limit table in force
// on the day of its trigger, the calendar of holidays in force on the day of the computation.
async function timeLimit(caseFileId: string, code: string, partyId: string, trigger: Date, electronic: boolean): Promise<void> {
  const now = clock.now();
  const rules = await timeLimitRules(trigger);
  const rule = rules.rules.find((r) => r.code === code);
  if (!rule) throw new Error(`no time-limit rule ${code}`);
  const calendar = await holidayCalendar(now);
  const result = computeTimeLimit({ rule, settings: rules.settings, trigger, electronic, calendar });
  const ruleSet = await getDb().ruleSet.findUnique({ where: { kind_version: { kind: 'TIME_LIMITS', version: rules.version } }, select: { id: true } });
  if (!ruleSet) throw new Error('time-limit rule table not loaded');
  await getDb().timeLimit.create({
    data: {
      caseFileId,
      ruleCode: code,
      ruleSetId: ruleSet.id,
      partyId,
      startsAt: result.startsAt,
      endsAt: result.endsAt,
      lastDay: result.lastDay,
      electronic,
      status: result.endsAt.getTime() > now.getTime() ? 'RUNNING' : 'ELAPSED',
      // What the computation relied on, kept with it (review P1-A-09): the tables' versions, the
      // calendar's horizon, and whatever unsettled it rests on, from which the case page reads its flag.
      computation: asJson({
        trigger: trigger.toISOString(),
        steps: result.steps,
        articles: result.articles,
        ruleVersion: rules.version,
        calendarVersion: calendar.version,
        coversUntil: calendar.coversUntil,
        uncertainties: result.uncertainties,
      }),
    },
  });
}

async function courtFee(caseFileId: string, content: DemoCaseContent, payerPartyId: string, payerUserId: string, at: Date): Promise<string> {
  const schedule = await feeSchedule(at);
  const filing = content.kind === 'APPEAL' ? 'APPEAL' : 'APPLICATION';
  const claims = content.claims
    .filter((c) => c.category === 'PRINCIPAL')
    .map((c) => ({ nature: c.nature, amountCents: c.dirhams === null ? null : c.dirhams * 100 }));
  const assessment = assessCourtFee({ claims, filing, schedule });
  const ruleSet = await getDb().ruleSet.findUnique({ where: { kind_version: { kind: 'FEES', version: schedule.version } }, select: { id: true } });
  if (!ruleSet) throw new Error('fee rule table not loaded');
  const operationRef = `DEMO-PAY-${String(content.number)}`;
  await getDb().feeAssessment.create({
    data: { caseFileId, filing, ruleSetId: ruleSet.id, totalCents: BigInt(assessment.totalCents), breakdown: asJson(assessment), assessedAt: at },
  });
  await getDb().payment.create({
    data: {
      caseFileId,
      purpose: 'COURT_FEE',
      amountCents: BigInt(assessment.totalCents),
      payerUserId,
      payerPartyId,
      status: 'SUCCEEDED',
      operationRef,
      paidAt: at,
    },
  });
  return operationRef;
}

async function fillCase(content: DemoCaseContent, ctx: SeedCaseContext): Promise<boolean> {
  const db = getDb();
  const courtKey: DemoCourtKey = content.kind === 'APPEAL' ? 'appeal' : 'firstInstance';
  const row = await db.caseFile.findFirst({
    where: { courtId: ctx.courtIds[courtKey], number: content.number, isDemo: true },
    include: { court: { select: { name: true, code: true } }, _count: { select: { parties: true } }, nextHearing: { select: { startsAt: true } } },
  });
  if (!row || row._count.parties > 0) return false;

  const now = clock.now();
  const panelId = ctx.panelIds[content.panel];
  const panel = await db.panel.findUnique({ where: { id: panelId }, select: { name: true } });
  const file: FileRow = {
    id: row.id,
    number: row.number,
    code: row.code,
    year: row.year,
    nationalRef: row.nationalRef,
    courtName: row.court.name,
    panelName: panel?.name ?? '',
  };
  const registeredAt = new Date(now.getTime() - 40 * DAY);
  const status = row.status;
  const stamped = status !== 'REGISTERED';
  const rapporteurUserId = content.rapporteur && stamped ? await userId(content.rapporteur) : null;

  // The parties with their quality, their addresses with their locality, and their counsel. Whether
  // an address lies within the court's district is read from the districts table in force, as at
  // registration (independent review IR-08), never assumed.
  const districts = await districtRules(now);
  const parties: Party[] = [];
  for (const [index, p] of content.parties.entries()) {
    const id = randomUUID();
    const account = p.litigant ? 'litigant' : (p.account ?? null);
    const litigantUserId = account ? await userId(account) : null;
    await db.caseParty.create({
      data: {
        id,
        caseFileId: file.id,
        side: p.side,
        personKind: p.personKind,
        publicEntityKind: p.publicEntityKind ?? null,
        displayName: p.name,
        quality: p.quality,
        legalForm: p.legalForm ?? null,
        idNumber: p.idNumber ?? null,
        litigantUserId,
        eServiceAcceptedAt: account ? registeredAt : null,
        position: index + 1,
      },
    });
    await db.partyAddress.create({
      data: {
        partyId: id,
        kind: p.personKind === 'NATURAL' ? 'DOMICILE' : 'REGISTERED_OFFICE',
        value: p.address,
        source: p.addressSource,
        locality: p.locality,
        withinCourtDistrict: addressWithinDistrict({ districts, courtCode: row.court.code, address: { locality: p.locality } }),
        validFrom: registeredAt,
      },
    });
    if (account) {
      await db.partyAddress.create({ data: { partyId: id, kind: 'ELECTRONIC', value: demoEmail(account), source: 'PLATFORM', validFrom: registeredAt } });
    }
    if (p.counsel) {
      await db.representation.create({
        data: { partyId: id, lawyerUserId: await userId(p.counsel), startedAt: registeredAt, accountServiceConsentAt: registeredAt },
      });
    }
    parties.push({ id, key: p.key, name: p.name });
  }
  const party = (key: string): Party => {
    const found = parties.find((p) => p.key === key);
    if (!found) throw new Error(`demo party missing: ${key}`);
    return found;
  };
  const first = parties[0];
  const second = parties[1];
  if (!first || !second) throw new Error('a demo file needs two parties');
  for (const c of content.claims) {
    await db.claim.create({
      data: {
        caseFileId: file.id,
        partyId: party(c.party).id,
        category: c.category,
        nature: c.nature,
        amountCents: c.dirhams === null ? null : BigInt(c.dirhams * 100),
        filedAt: registeredAt,
        // The party who makes it, as registration records it (decision 92).
        claimants: { create: [{ partyId: party(c.party).id }] },
      },
    });
  }

  // What the first party's counsel deposited, and the court fee.
  const firstCounsel = content.parties[0]?.counsel ?? 'lawyer.plaintiff';
  const firstCounselId = await userId(firstCounsel);
  const appeal = content.kind === 'APPEAL';
  const application = await storeDocument({
    caseFileId: file.id,
    bytes: depositedPdf(appeal ? 'appeal' : 'application'),
    mediaType: 'application/pdf',
    docType: 'APPLICATION',
    title: appeal ? DEMO_TEXTS.appealTitle : DEMO_TEXTS.applicationTitle,
    visibility: 'CASE',
    channel: 'ELECTRONIC',
    declaredNature: 'ORIGINAL',
    generated: false,
    depositedByUserId: firstCounselId,
    depositedByPartyId: first.id,
  });
  const exhibit = await storeDocument({
    caseFileId: file.id,
    bytes: depositedPdf('exhibit'),
    mediaType: 'application/pdf',
    docType: 'EXHIBIT',
    title: DEMO_TEXTS.exhibitTitle,
    visibility: 'CASE',
    channel: 'ELECTRONIC',
    declaredNature: 'CERTIFIED_COPY',
    generated: false,
    depositedByUserId: firstCounselId,
    depositedByPartyId: first.id,
  });
  const paymentRef = await courtFee(file.id, content, first.id, firstCounselId, registeredAt);
  const fee = await db.payment.findFirst({
    where: { caseFileId: file.id, operationRef: paymentRef },
    select: { amountCents: true, purpose: true, intent: { select: { breakdown: true } } },
  });
  // The mark of the amount is read from the assessment stored on the file, as everywhere it is shown.
  const assessments = await db.feeAssessment.findMany({ where: { caseFileId: file.id }, select: { totalCents: true, breakdown: true } });
  const counselName = (await db.user.findUnique({ where: { id: firstCounselId }, select: { fullName: true } }))?.fullName ?? '';
  await generated(
    file,
    'registration-receipt',
    t('documents.title.registration-receipt'),
    {
      filingName: appeal ? DEMO_TEXTS.appealTitle : DEMO_TEXTS.applicationTitle,
      firstInstance: appeal ? [] : [{}],
      appeal: appeal ? [{}] : [],
      depositor: counselName,
      depositDate: formatMoroccoDate(registeredAt),
      depositTime: formatMoroccoTime(registeredAt),
      exhibits: [
        { title: appeal ? DEMO_TEXTS.appealTitle : DEMO_TEXTS.applicationTitle, nature: t('case.nature.ORIGINAL'), hash: application.sha256 },
        { title: DEMO_TEXTS.exhibitTitle, nature: t('case.nature.CERTIFIED_COPY'), hash: exhibit.sha256 },
      ],
      paymentRef,
      feeAmount: dirhamsText(fee?.amountCents ?? 0n),
      feeProvisional: fee && paidAmountUncertain(fee, assessments) ? t('common.provisionalValue') : '',
    },
    [],
    'CASE',
    'RECEIPT',
  );

  const facts: string[] = [];
  const history: [string, string, string][] = [];
  const hearingDay = row.nextHearing ? formatMoroccoDate(row.nextHearing.startsAt) : '';
  // As the core's table declares each act (review of the IR-10 fix): «تأشير» moves no file, the
  // confirmation of the rapporteur moves it (art. 628).
  if (stamped) history.push(['case.registration.stamp', 'REGISTERED', 'REGISTERED'], ['case.rapporteur.confirm', 'REGISTERED', 'RAPPORTEUR_ASSIGNED']);
  if (stamped && row.nextHearing) history.push(['case.hearing.set', 'RAPPORTEUR_ASSIGNED', 'RAPPORTEUR_ASSIGNED']);
  if (stamped && status !== 'RAPPORTEUR_ASSIGNED') history.push([appeal ? 'case.appeal.order-service' : 'case.summons.order', 'RAPPORTEUR_ASSIGNED', 'IN_NOTIFICATION']);

  // The summons order, signed by the judge who gave it.
  if (stamped && rapporteurUserId && content.rapporteur) {
    const rapporteurRole: RoleCode = appeal ? 'COUNSELLOR_RAPPORTEUR' : 'JUDGE_RAPPORTEUR';
    const judge = await signer(content.rapporteur, rapporteurRole);
    const summonsId = await generated(
      file,
      'order',
      DEMO_TEXTS.summonsTitle,
      { judgeName: judge.name, judgeRole: t(`roles.${judge.role}`), basis: basisText('case.summons.order'), paragraphs: [{ text: DEMO_TEXTS.summons.replace('{date}', hearingDay) }] },
      [judge],
      'CASE',
      'ORDER',
    );
    if (summonsId) await circle(summonsId, 'ORDER', [judge], 1, ctx.signingSecret);
  }

  const served = new Date(now.getTime() - 4 * DAY);
  const bailiff = await userId('bailiff.first');
  const servedFacts = new Map<string, string[]>();
  const addPartyFact = (partyId: string, fact: string) => servedFacts.set(partyId, [...(servedFacts.get(partyId) ?? []), fact]);

  if (status === 'IN_NOTIFICATION') {
    // «ENVELOPES_READY» is read from this envelope (decision 73), never stored.
    await db.envelope.create({
      data: { caseFileId: file.id, partyId: second.id, purpose: 'SUMMONS', channel: 'BAILIFF', agentUserId: bailiff, status: 'READY', createdAt: now },
    });
  } else if (stamped && status !== 'RAPPORTEUR_ASSIGNED') {
    for (const p of parties.slice(1)) {
      const declared = content.parties.find((c) => c.key === p.key);
      const electronic = declared?.litigant === true || declared?.account !== undefined;
      await db.envelope.create({
        data: {
          caseFileId: file.id,
          partyId: p.id,
          purpose: appeal ? 'APPEAL' : 'SUMMONS',
          channel: electronic ? 'ELECTRONIC' : 'BAILIFF',
          agentUserId: electronic ? null : bailiff,
          status: 'SERVED',
          dispatchedAt: new Date(registeredAt.getTime() + 3 * DAY),
          servedAt: new Date(registeredAt.getTime() + 6 * DAY),
          createdAt: new Date(registeredAt.getTime() + 2 * DAY),
        },
      });
      addPartyFact(p.id, 'SERVED');
    }
    history.push(['case.envelopes.dispatch', 'IN_NOTIFICATION', 'IN_PREPARATION']);
  }

  if (status === 'IN_PREPARATION' && !appeal) {
    const defenseCounsel = content.parties[1]?.counsel;
    if (defenseCounsel) {
      await storeDocument({
        caseFileId: file.id,
        bytes: depositedPdf('brief'),
        mediaType: 'application/pdf',
        docType: 'BRIEF',
        title: DEMO_TEXTS.briefTitle,
        visibility: 'CASE',
        channel: 'ELECTRONIC',
        declaredNature: 'ORIGINAL',
        generated: false,
        depositedByUserId: await userId(defenseCounsel),
        depositedByPartyId: second.id,
      });
      history.push(['case.brief.file', 'IN_PREPARATION', 'IN_PREPARATION']);
    }
  }

  if (status === 'IN_EXPERTISE' && content.rapporteur) {
    const judge = await signer(content.rapporteur, 'JUDGE_RAPPORTEUR');
    const orderId = await generated(
      file,
      'order',
      DEMO_TEXTS.expertiseTitle,
      { judgeName: judge.name, judgeRole: t(`roles.${judge.role}`), basis: basisText('case.investigation.order'), paragraphs: [{ text: DEMO_TEXTS.expertise }, { text: DEMO_TEXTS.deposit }] },
      [judge],
      'CASE',
      'ORDER',
    );
    if (orderId) await circle(orderId, 'ORDER', [judge], 1, ctx.signingSecret);
    // The order as the act writes it, whole (trigger Investigation_guard: its row never changes once its document is set); the
    // roll entry of the demo expert is written before the files are filled (seed.ts). That the party is charged with the sum
    // is read from this row (depositPartyId, depositDueFrom), never stored as a fact of the party.
    const expert = await db.expertRollEntry.findFirst({ where: { userId: await userId('expert.accounting') }, select: { id: true } });
    await db.investigation.create({
      data: {
        caseFileId: file.id,
        kind: 'EXPERTISE',
        source: 'ORDER',
        requestedByPartyId: first.id,
        points: [...DEMO_INVESTIGATION.points],
        expertUserId: await userId('expert.accounting'),
        ...(expert ? { expertRollEntryId: expert.id } : {}),
        ...(orderId ? { orderDocumentId: orderId } : {}),
        depositAmountCents: BigInt(DEMO_INVESTIGATION.depositCents),
        depositPartyId: first.id,
        depositDueFrom: served,
        createdAt: served,
      },
    });
    facts.push('INVESTIGATION_ONGOING');
    await timeLimit(file.id, 'INVESTIGATION_DEPOSIT', first.id, served, true);
    await timeLimit(file.id, 'EXPERT_CHALLENGE', second.id, served, true);
    history.push(['case.investigation.order', 'IN_PREPARATION', 'IN_EXPERTISE']);
  }

  if (status === 'IN_DELIBERATION' || status === 'JUDGMENT_ISSUED') {
    const pronounced = status === 'JUDGMENT_ISSUED';
    const panelKey: DemoPanelKey = content.panel;
    const signers = pronounced
      ? [await signer('panel.president', 'PANEL_PRESIDENT', ctx.panelIds[panelKey]), await signer('judge.rapporteur', 'JUDGE_RAPPORTEUR', ctx.panelIds[panelKey]), await signer('clerk.hearing', 'CLERK_HEARING')]
      : [await signer('judge.rapporteur', 'PANEL_PRESIDENT', ctx.panelIds[panelKey]), await signer('clerk.hearing', 'CLERK_HEARING')];
    const pronouncedAt = new Date(now.getTime() - 6 * DAY);
    const defendants = parties.slice(1).map((p) => p.name).join(DEMO_TEXTS.nameJoiner);
    const judgmentId = await generated(
      file,
      'judgment',
      DEMO_TEXTS.judgmentTitle,
      {
        courtName: file.courtName,
        panelName: file.panelName,
        pronouncementDate: pronounced ? formatMoroccoDate(pronouncedAt) : hearingDay,
        plaintiff: first.name,
        defendants,
        plaintiffQuality: content.judgment?.plaintiffQuality ?? '',
        defendantsQuality: content.judgment?.defendantsQuality ?? '',
        facts: (content.judgment?.facts ?? []).map((text) => ({ text })),
        reasoning: (content.judgment?.reasoning ?? []).map((text) => ({ text })),
        operative: (content.judgment?.operative ?? []).map((text) => ({ text })),
      },
      signers,
      pronounced ? 'CASE' : 'PANEL',
      'JUDGMENT',
    );
    const circleId = judgmentId ? await circle(judgmentId, 'JUDGMENT', signers, pronounced ? signers.length : 1, ctx.signingSecret) : null;
    await db.decision.create({
      data: {
        caseFileId: file.id,
        kind: 'JUDGMENT',
        subjectCode: 'MERITS',
        documentId: judgmentId,
        signatureCircleId: circleId,
        issuedAt: pronounced ? pronouncedAt : now,
        pronouncedAt: pronounced ? pronouncedAt : null,
      },
    });
    facts.push('MINUTES_SIGNED', 'JUDGMENT_DRAFTED');
    history.push(['case.hearing.reserve', 'READY', 'IN_DELIBERATION'], ['case.judgment.draft', 'IN_DELIBERATION', 'IN_DELIBERATION']);
    if (pronounced) {
      history.push(['case.judgment.pronounce', 'IN_DELIBERATION', 'JUDGMENT_ISSUED']);
      addPartyFact(first.id, 'JUDGMENT_CREDITOR');
      // The judgment served: through the litigant's account, and by a bailiff.
      for (const [index, p] of parties.slice(1).entries()) {
        const declared = content.parties.find((c) => c.key === p.key);
      const electronic = declared?.litigant === true || declared?.account !== undefined;
        const servedAt = new Date(now.getTime() - (electronic ? 4 : 2) * DAY);
        await db.envelope.create({
          data: {
            caseFileId: file.id,
            partyId: p.id,
            purpose: 'JUDGMENT',
            channel: electronic ? 'ELECTRONIC' : 'BAILIFF',
            agentUserId: electronic ? null : bailiff,
            status: 'SERVED',
            dispatchedAt: new Date(servedAt.getTime() - DAY),
            servedAt,
            documentId: judgmentId,
            createdAt: new Date(servedAt.getTime() - (index + 2) * DAY),
          },
        });
        addPartyFact(p.id, 'JUDGMENT_SERVED');
        await timeLimit(file.id, 'APPEAL', p.id, servedAt, electronic);
      }
    } else {
      await db.caseFile.update({ where: { id: file.id }, data: { pronouncementDate: row.nextHearing ? moroccoDay(row.nextHearing.startsAt) : null } });
    }
  }

  for (const [partyId, partyFacts] of servedFacts) {
    await db.caseParty.update({ where: { id: partyId }, data: { facts: partyFacts } });
  }
  await db.caseFile.update({
    where: { id: file.id },
    data: {
      kind: appeal ? 'APPEAL' : 'FIRST_INSTANCE',
      caseType: content.caseType,
      subject: content.subject,
      panelId,
      rapporteurUserId,
      procedure: 'WRITTEN',
      registeredAt,
      registrationStampedAt: stamped ? new Date(registeredAt.getTime() + DAY) : null,
      facts,
    },
  });
  await transitions(file.id, history);
  return true;
}

function dirhamsText(cents: bigint): string {
  const whole = (cents / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  // Centimes only when there are some (glossary rule 7: «486.000 درهم»).
  const fraction = cents % 100n;
  return t('case.amount', { amount: fraction === 0n ? whole : `${whole},${fraction.toString().padStart(2, '0')}` });
}

/**
 * Review IR-40: the demo files seeded before the fix carry a name in
 * "caseType", and the code inside their number is not their type's (1067 was
 * 1067/8201 for a damages claim, 312 was 312/8228, a code the table does not
 * hold). Each gets the code of the table as its type and the same code inside
 * its number, in place, with one event, and nothing else of the file changes:
 * neither its number, nor its year, nor its national identifier, which never
 * change (decision 53). Returns how many were recoded.
 */
async function recodeDemoCaseTypes(): Promise<number> {
  const rows = await getDb().caseFile.findMany({
    where: { isDemo: true, caseType: { not: null } },
    select: { id: true, caseType: true, code: true },
    orderBy: { id: 'asc' },
  });
  let recoded = 0;
  for (const row of rows) {
    const fromType = row.caseType ?? '';
    const toType = LEGACY_DEMO_CASE_TYPES[fromType] ?? fromType;
    if (!/^\d+$/.test(toType)) continue;
    const toCode = Number(toType);
    if (toType === fromType && toCode === row.code) continue;
    await eventTransaction(async (tx) => {
      const updated = await tx.caseFile.updateMany({ where: { id: row.id, caseType: fromType, code: row.code }, data: { caseType: toType, code: toCode } });
      if (updated.count === 1) {
        await appendEvent(tx, { action: 'demo.case.type.recoded', details: { caseFileId: row.id, fromType, toType, fromCode: row.code, toCode } });
        recoded += 1;
      }
    });
  }
  return recoded;
}

/**
 * Review V-03: the demo files filled in Phase 1, before the quality of a party and
 * the place of its address existed (migration 20261126140000), keep parties
 * without their quality and addresses without their locality, which a file filled
 * now has. Each party the fixture knows (the same name, side and kind of person;
 * or the same place, side and kind with the fixture's own address, its name having
 * changed since) gets the quality and the legal form it lacks, and each of its main addresses
 * that is the fixture's own (the same text) the locality it lacks and, from the
 * districts table in force, whether it lies within the court's district. Nothing
 * a party or an address already holds is changed, and a party the fixture does not
 * know is left as it is. One event per file, only when something was filled, in
 * the transaction of its changes: a later run fills nothing and records nothing.
 * Returns how many files were completed.
 */
async function completeDemoParties(ctx: SeedCaseContext): Promise<number> {
  const db = getDb();
  const districts = await districtRules(clock.now());
  let completed = 0;
  for (const content of DEMO_CASE_CONTENT) {
    const courtKey: DemoCourtKey = content.kind === 'APPEAL' ? 'appeal' : 'firstInstance';
    const file = await db.caseFile.findFirst({
      where: { courtId: ctx.courtIds[courtKey], number: content.number, isDemo: true, filingDraft: { is: null } },
      select: { id: true, court: { select: { code: true } } },
    });
    if (!file) continue;
    await eventTransaction(async (tx) => {
      const rows = await tx.caseParty.findMany({
        where: { caseFileId: file.id },
        select: {
          id: true,
          side: true,
          personKind: true,
          displayName: true,
          position: true,
          quality: true,
          legalForm: true,
          addresses: { where: { kind: { in: ['DOMICILE', 'REGISTERED_OFFICE'] } }, select: { id: true, value: true, locality: true, withinCourtDistrict: true } },
        },
        orderBy: { position: 'asc' },
      });
      let parties = 0;
      let addresses = 0;
      let unmatched = 0;
      for (const row of rows) {
        // The fixture's party: the same name, side and kind of person; or, its name changed since the
        // file was filled (the linguistic review of Phase 1, b0251b6), the party at the same place with
        // the same side and kind and the fixture's own address.
        const atPlace = content.parties[row.position - 1];
        const fixture =
          content.parties.find((p) => p.name === row.displayName && p.side === row.side && p.personKind === row.personKind) ??
          (atPlace && atPlace.side === row.side && atPlace.personKind === row.personKind && row.addresses.some((a) => a.value === atPlace.address) ? atPlace : undefined);
        if (!fixture) {
          unmatched += 1;
          continue;
        }
        const quality = row.quality ?? fixture.quality;
        const legalForm = row.legalForm ?? fixture.legalForm ?? null;
        if (quality !== row.quality || legalForm !== row.legalForm) {
          await tx.caseParty.update({ where: { id: row.id }, data: { quality, legalForm } });
          parties += 1;
        }
        for (const address of row.addresses) {
          if (address.value !== fixture.address) continue;
          const locality = address.locality ?? fixture.locality;
          const within = address.withinCourtDistrict ?? addressWithinDistrict({ districts, courtCode: file.court.code, address: { locality } });
          if (locality === address.locality && within === address.withinCourtDistrict) continue;
          await tx.partyAddress.update({ where: { id: address.id }, data: { locality, withinCourtDistrict: within } });
          addresses += 1;
        }
      }
      if (parties + addresses === 0) return;
      await appendEvent(tx, { action: 'demo.parties.completed', caseFileId: file.id, details: { caseFileId: file.id, parties, addresses, unmatched } });
      completed += 1;
    });
  }
  return completed;
}

/** Fills every demo case file not yet filled; returns how many were filled. */
export async function seedCaseContent(ctx: SeedCaseContext): Promise<number> {
  // The demo signing secret is the demo password (decision recorded in docs/decisions.md).
  // The notification clerk signs the summons at «تنفيذ» (art. 84; Phase 3, شطر 5أ); the bailiffs sign their certificates
  // of delivery (art. 85; lot 6ب).
  for (const key of ['judge.rapporteur', 'panel.president', 'clerk.hearing', 'counsellor.rapporteur', 'judge.in-charge', 'clerk.notification', 'clerk.notification.second', 'bailiff.first', 'bailiff.second', 'bailiff.third', 'clerk.notification.third', 'judge.rapporteur.fourth', 'judge.rapporteur.fifth', 'judge.rapporteur.sixth', 'judge.rapporteur.seventh', 'judge.rapporteur.eighth', 'judge.rapporteur.ninth', 'judge.rapporteur.model', 'judge.rapporteur.tenth']) {
    const id = await userId(key);
    const existing = await getDb().signingCredential.findUnique({ where: { userId: id }, select: { id: true } });
    if (!existing) await setSigningSecret(id, ctx.signingSecret);
  }
  await recodeDemoCaseTypes();
  await completeDemoParties(ctx);
  let filled = 0;
  for (const content of DEMO_CASE_CONTENT) {
    if (await fillCase(content, ctx)) filled += 1;
  }
  return filled;
}
