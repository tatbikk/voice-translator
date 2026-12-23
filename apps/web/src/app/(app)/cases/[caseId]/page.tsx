import { authorize, clientParties, formatMoroccoDate, moroccoDay, isLawyerAssistantRole, lawArticles, onCourtSide, orderableChannels, ORDERED_CHANNELS, roleLabelKey, SECURITY_POLICY, statusLabelKey, type CaseTab, type HearingProposal, type RoleCode } from '@mahkama/core';
import { NotificationList } from '@/components/shell/NotificationList';
import type { Metadata } from 'next';
import { translator, type Translator } from '@/i18n/translate';
import { CaseNumber } from '@/components/ui/CaseNumber';
import { DeadlineCounter } from '@/components/ui/DeadlineCounter';
import { deadlineState } from '@/components/case/deadline-state';
import { LimitExplanation } from '@/components/case/LimitExplanation';
import { JudgeNotesPanel } from '@/components/case/JudgeNotesPanel';
import { FileDownloadCard, LegalAidPanel, LitigantStagePanel } from '@/components/case/SpacePanels';
import { SignedActWindow } from '@/components/case/SignedActWindow';
import { WrittenOrdersPanel } from '@/components/case/WrittenOrdersPanel';
import { WrittenOrderWindow } from '@/components/case/WrittenOrderWindow';
import { judgeNotesOf } from '@/server/notes/judge-notes';
import { legalAidOf } from '@/server/cases/legal-aid';
import { writtenOrdersOf } from '@/server/orders/written';
import { EmptyState } from '@/components/ui/EmptyState';
import { PageHeader } from '@/components/ui/PageHeader';
import { ProvisionalMark } from '@/components/ui/ProvisionalMark';
import { TABLE } from '@/components/ui/table-style';
import { TableFrame } from '@/components/ui/TableFrame';
import { Tabs, type TabItem } from '@/components/ui/Tabs';
import { Frame } from '@/components/shell/Frames';
import { AddressActButton } from '@/components/case/AddressActs';
import { addressChangeOptions } from '@/server/cases/address-notice';
import { VerifySignatures } from '@/components/case/VerifySignatures';
import { BriefsList } from '@/components/case/BriefsList';
import { EndCounselButton } from '@/components/case/EndCounselButton';
import { ExchangeActButton, type ExchangePartyChoice } from '@/components/case/ExchangeActs';
import { ExchangeTimeline, type ExchangeLimit } from '@/components/case/ExchangeTimeline';
import { HEARING_ACT_CODES, HearingActsSection, HearingResults, type HearingActView } from '@/components/case/HearingSections';
import { attendanceForm, decisionPreview } from '@/server/hearings/decisions';
import { MINUTES_ACT_CODES, MinutesSection } from '@/components/case/MinutesSection';
import { minutesOf } from '@/server/hearings/minutes';
import { InvestigationActButton, InvestigationDepositPanel } from '@/components/case/InvestigationActs';
import { InvestigationRegister } from '@/components/case/InvestigationRegister';
import { expertIncidentActs } from '@/components/case/expert-incident-acts';
import { prosecutionActs } from '@/components/case/prosecution-acts';
import { IncompetencePanel, PresentationPanel } from '@/components/case/ProsecutionPanels';
import { incompetenceTrackOf, presentationOf } from '@/server/prosecution/view';
import { PREPARATION_ACTS, preparationActs } from '@/components/case/preparation-acts';
import { PreparationOrdersPanel } from '@/components/case/PreparationOrdersPanel';
import { originalChoicesOf, preparationOrdersOf } from '@/server/orders/view';
import { expertRoll, investigationRegister, missionChoice } from '@/server/investigations/view';
import { exchangePartiesOf, type BriefView } from '@/server/briefs/view';
import { readyHearingsOf } from '@/server/briefs/ready-hearings';
import { buttonClass } from '@/components/ui/Button';
import { dateTime, dirhams, longDay } from '@/components/case/format';
import { CaseActionButton, type ActButtonProps, type ActKind, type SummonsPartyChoice } from '@/components/case/CaseActionButton';
import { dictionary } from '@/i18n/dictionary';
import { actionViews } from '@/server/cases/actions-view';
import { executorKind } from '@/server/cases/executors';
import { changeOptions, proposalChoices } from '@/server/assignment/screen';
import { caseResource } from '@/server/cases/resources';
import { caseView, type CaseView } from '@/server/cases/view';
import { clock } from '@/server/clock';
import { IndicativeDeadline } from '@/components/case/IndicativeDeadline';
import { PreliminaryReview } from '@/components/case/PreliminaryReview';
import { CertificatesToAssess } from '@/components/case/CertificatesToAssess';
import { FormerHearingCertificates } from '@/components/case/FormerHearingCertificates';
import { assessedCertificateNotes, certificatesOfFormerHearing, certificatesToAssess } from '@/server/cases/certificates-to-assess';
import { mentionableBriefs } from '@/server/prosecution/mentions';
import { depositCeiling } from '@/server/investigations/order';
import { CertificateNotes } from '@/components/case/CertificateNotes';
import { FailedServiceParties } from '@/components/case/FailedServiceParties';
import type { FailureActCode } from '@/components/case/FailedServiceActs';
import { FAILURE_ACTS, failedServiceParties } from '@/server/cases/failed-service-parties';
import { reviewOf } from '@/server/cases/review';
import { cureDraftOf } from '@/server/cases/cure-defects';
import { hearingChoicesOf } from '@/server/cases/hearing';
import { summonsPartiesOf } from '@/server/cases/summons';
import { referralChoicesOf } from '@/server/cases/referral';
import { readyEnvelopesOf } from '@/server/cases/dispatch';
import { bailiffsOf } from '@/server/filings/drafts';
import { legalBasisText } from '@/components/shell/legal-basis-text';
import { requirePage } from '@/server/permissions/guard';
import { screenMetadata } from '@/server/page-metadata';

export const generateMetadata = (): Promise<Metadata> => screenMetadata('screens.case');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** The acts executed from the action bar (Phase 2), by the fields their window asks for. */
const ACT_KINDS: Readonly<Record<string, ActKind>> = {
  'case.registration.stamp': 'plain',
  'case.registration.note-to-judge': 'note',
  'case.prosecution.conclusions': 'upload',
  'case.commissioner.opinion': 'upload',
  // Station 3 (decision 113): «تعيين» of the proposal, «تغيير» and «تغيير القاضي المقرر» with a reason.
  'case.rapporteur.confirm': 'confirm-assignment',
  'case.rapporteur.assign-other': 'named-judge',
  'case.rapporteur.change': 'named-judge',
  // Station 4 (lot 4d): «إنذار بتصحيح المسطرة», its grounds, its ready text, its days and its addressees (decision 124).
  'case.order.cure-defects': 'cure-defects',
  // Station 4 (lot 4هـ): «تعيين الجلسة», one of «جدول جلسات الهيئة», the proposed one marked.
  'case.hearing.set': 'hearing-set',
  // Station 4 (lot 4و): the summons, its reissue and another channel, each signed.
  'case.summons.order': 'summons',
  'case.summons.reissue': 'summons-reissue',
  'case.service.order-channel': 'order-channel',
  // Station 4 (lot 4ز): «إحالة على النيابة العامة», a ground of the referral table in force and a reason, signed.
  'case.prosecution.refer': 'prosecution-refer',
  // Station 4 at the notification office (شطر 5أ): «تنفيذ», the ready envelopes it dispatches listed, signed.
  'case.envelopes.dispatch': 'dispatch',
  // Station 4 (شطر 6أ): «تعيين المفوض القضائي», one bailiff of the directory of the file's court (art. 87).
  'case.bailiff.designate': 'bailiff-designate',
};

/** The acts that lead to a page of their own, with its form (lot 4ب): the brief editor, electronic or on paper. */
const ACT_PAGES: Readonly<Record<string, string>> = {
  'case.brief.file': 'briefs/new',
  'case.brief.file-paper': 'briefs/new',
};

/** The acts of lot 4ز, offered beside the panel they belong to; her conclusions stay in the bar, as before. */
const PANEL_ACTS: readonly string[] = [
  'case.prosecution.present',
  'case.prosecution.receive',
  'case.prosecution.request-time',
  'case.prosecution.grant-time',
  'case.incompetence.confirm',
  'case.incompetence.raise',
  'case.incompetence.record-judgment',
];

/** «أمر بصيغة القاضي» and the record of its execution (lot 4ك), offered in their own section. */
const WRITTEN_ORDER_ACTS: readonly string[] = ['case.order.written', 'case.order.record-execution'];

/** The acts of lot 4و offered beside each party too, for that party alone (plan decision 7). */
const PARTY_ACTS = ['case.summons.reissue', 'case.service.order-channel'] as const;

/**
 * The channels «الأمر بالتبليغ بطريقة أخرى» offers for the parties named: the account only if each has one
 * (plan decision 5). On the action bar, the window offers them by the parties ticked (review of lot 4و, finding 3).
 */
const channelsFor = (parties: readonly SummonsPartyChoice[]) => orderableChannels(parties.map((p) => p.account));

/**
 * The warning of a hearing earlier than the proposal (decision 55), by the rule that governs: art. 88
 * attaches the postponement to its own five and fifteen days only; art. 89 states no consequence, and
 * none is said (review of lot 4هـ, C-1; س81).
 */
function earlierWarning(t: Translator, p: HearingProposal, day: string): string {
  const rule = p.governing?.ruleCode;
  if (rule === 'APPEARANCE_IN_DISTRICT' || rule === 'APPEARANCE_IN_KINGDOM') return t('case.act.hearingEarlier', { day });
  if (rule === 'APPEARANCE_ABROAD') return t('case.act.hearingEarlierAbroad', { day });
  return t('case.act.hearingEarlierPlain', { day });
}

/** The proposal as the window states it: its day, its hearing, its reason in plain words, and its mark (lot 4هـ). */
function proposalView(t: Translator, p: HearingProposal) {
  const day = longDay(p.earliestDay);
  const reason = p.hearingId === null
    ? t('case.hearing.proposal.none', { day })
    : p.governing === null
      ? t('case.hearing.proposal.nobody', { day })
      : t('case.hearing.proposal.reason', {
          day,
          rule: t(`case.deadlines.rule.${p.governing.ruleCode}`),
          articles: legalBasisText(t, lawArticles(...p.articles)),
        });
  const unknown = p.uncertainties.some((u) => u.kind === 'UNKNOWN_PLACE') ? ` ${t('case.hearing.proposal.unknown')}` : '';
  return {
    earliestDay: p.earliestDay,
    earliestLabel: day,
    hearingId: p.hearingId,
    reason: `${reason}${unknown}`,
    provisional: p.uncertainties.length > 0,
    earlierWarning: earlierWarning(t, p, day),
  };
}

// «صفحة الملف» (interface book, «العناصر المشتركة»): the header, the eight
// tabs and «الإشعارات» of the conception (decision 119), read-only in Phase 1, and beside them the actions the subject's role
// may take in the file's state, each with the three lines of its confirmation
// window. Everything shown was filtered on the server for this subject.
export default async function CasePage({ params }: { params: Promise<{ caseId: string }> }) {
  const context = await requirePage('case', 'case.view', async () => {
    const { caseId } = await params;
    return UUID.test(caseId) ? caseResource(caseId, clock.now()) : null;
  });
  const t = translator(context.locale);
  const resource = context.resource;
  if (resource?.kind !== 'case') return null;
  const view = await caseView(resource.snapshot.caseFileId, context.subject, resource.snapshot);
  if (!view) return null;
  const actions = actionViews(t, context.subject, resource, { mode: context.mode, demoToolsEnabled: context.demoToolsEnabled, now: clock.now() });
  // «الفحص الأولي» (lot 4c): each part to whom the core gives it, none to a party or its counsel.
  const review = await reviewOf(resource.snapshot.caseFileId, context.subject, resource.snapshot, clock.now());
  const h = view.header;
  const numberLabel = t('common.caseNumberLabel');
  const actDict = dictionary(context.locale, ['errors.', 'common.', 'filing.choose', 'registry.', 'case.act.', 'case.certificates.', 'case.serviceFailure.', 'case.hearing.proposal.title', 'case.counselEnd.', 'case.amount', 'exchange.', 'investigations.', 'case.address.', 'case.parties.address.', 'localities.', 'roles.', 'writtenOrders.', 'judgeNotes.', 'case.prosecution.mentions.']);
  // «إشعار بتغيير العنوان» and «تعيين محل المخابرة» (lot 4ي): the clients and the files reached, read only for counsel who holds one.
  const addressOptions = actions.some((a) => a.code === 'case.address.change-notice' || a.code === 'case.address.elect')
    ? await addressChangeOptions(context.subject, resource.snapshot, clock.now())
    : null;
  // The assistant holds no act of the file: he reaches the editor of a brief he prepares by a link (lot 4ي).
  const preparesBriefs =
    isLawyerAssistantRole(context.subject.role) && authorize(context.subject, 'brief.draft.create', resource, { mode: context.mode, demoToolsEnabled: context.demoToolsEnabled, now: clock.now() }).allowed;
  // The judges the acts of station 3 offer, read only when the subject holds one of them.
  const has = (code: string) => actions.some((a) => a.code === code);
  const choices =
    has('case.rapporteur.confirm') || has('case.rapporteur.assign-other')
      ? await proposalChoices(context.subject, resource.snapshot, clock.now())
      : { proposedUserId: null, proposedName: null, others: [] };
  const changeJudges = has('case.rapporteur.change') ? await changeOptions(context.subject, resource.snapshot, clock.now()) : [];
  // The ready text of the warning and its addressees, read only when the subject may give it (lot 4d).
  const cure = has('case.order.cure-defects') ? await cureDraftOf(resource.snapshot.caseFileId, context.subject, resource.snapshot, clock.now()) : null;
  // «جدول جلسات الهيئة» and the proposed hearing, read only when the subject may set the hearing (lot 4هـ).
  const hearingChoices = has('case.hearing.set') ? await hearingChoicesOf(resource.snapshot.caseFileId, context.subject, resource.snapshot, clock.now()) : null;
  const hearingProps = hearingChoices
    ? {
        hearings: hearingChoices.hearings.map((c) => ({ id: c.id, day: c.day, label: dateTime(t, c.startsAt), room: c.room, proposed: c.proposed })),
        ...(hearingChoices.proposal ? { proposal: proposalView(t, hearingChoices.proposal) } : {}),
      }
    : {};
  // The parties a summons calls and their channels, to the court's side alone (lot 4و; conception row ت-186).
  const summonsParties: SummonsPartyChoice[] | null = (await summonsPartiesOf(resource.snapshot.caseFileId, context.subject, resource.snapshot))?.map((p) => ({
    id: p.id,
    name: p.name,
    channel: p.channel,
    channelLabel: t(`case.services.channel.${p.channel}`),
    account: p.account,
  })) ?? null;
  const summonsProps = (code: string) =>
    summonsParties && (code === 'case.summons.order' || code === 'case.summons.reissue' || code === 'case.service.order-channel')
      ? { summonsParties, ...(code === 'case.service.order-channel' ? { channels: [...ORDERED_CHANNELS] } : {}) }
      : {};
  // The grounds of the referral table in force, read only when the subject may refer the file (lot 4ز).
  const referralGrounds = has('case.prosecution.refer')
    ? ((await referralChoicesOf(resource.snapshot.caseFileId, context.subject, resource.snapshot, clock.now())) ?? []).map((g) => {
        const itemKey = `case.act.referralItem.${String(g.article)}.${String(g.item)}`;
        const item = t(itemKey);
        const ground = t(`case.act.referralGround.${g.ground}`, { article: g.article, item: g.item });
        return { ground: g.ground, item: g.item, recorded: g.recorded, label: item === itemKey ? ground : `${ground}: ${item}` };
      })
    : [];
  // The envelopes «تنفيذ» dispatches, read only when the subject may execute (شطر 5أ).
  const dispatchEnvelopes = has('case.envelopes.dispatch')
    ? ((await readyEnvelopesOf([resource.snapshot.caseFileId])).get(resource.snapshot.caseFileId) ?? []).map((e) => ({
        id: e.id,
        label: t('serviceOffice.envelopeLabel', { party: e.party, purpose: t(`case.services.purpose.${e.purpose}`), channel: t(`case.services.channel.${e.channel}`) }),
      }))
    : [];
  // The directory of the bailiffs of the file's court, read only when the subject may designate one (شطر 6أ).
  const bailiffs = has('case.bailiff.designate') ? await bailiffsOf(resource.snapshot.courtId) : [];
  // «شهادات تنتظر ترتيب أثرها»: the certificates filed whose effect the rapporteur draws (شطر 6ب-2, decision 142).
  const certificates = await certificatesToAssess(resource.snapshot.caseFileId, context.subject, resource.snapshot, clock.now());
  // The certificates of summonses to a hearing the file left, for the rapporteur alone (F4-02; lot 5أ).
  const formerHearing = await certificatesOfFormerHearing(resource.snapshot.caseFileId, context.subject, resource.snapshot);
  // «ملاحظات المفوض القضائي في الشهادات»: the notes of the certificates whose effect was drawn, for the court's side alone (F3-34).
  const certificateNotes = await assessedCertificateNotes(resource.snapshot.caseFileId, context.subject, resource.snapshot);
  const assessLines = (outcome: 'served' | 'refused' | 'failed') => {
    const a = actions.find((x) => x.code === `case.certificate.assess.${outcome}`);
    return a
      ? {
          title: a.label,
          effectLabel: t('actions.confirm.effect'),
          effect: a.effect,
          notifiedLabel: t('actions.confirm.notified'),
          notified: a.notified,
          basisLabel: t('actions.confirm.legalBasis'),
          basis: a.legalBasis,
          confirm: t('common.confirm'),
          cancel: t('common.cancel'),
        }
      : null;
  };
  // The three acts of the effect are taken in that section, not in the bar.
  // «الأطراف الذين تعذر تبليغهم» (lot 6ج): the three acts of impossible service name a party, so they are taken in that section.
  const failedParties = await failedServiceParties(resource.snapshot.caseFileId, context.subject, resource.snapshot, clock.now());
  const failureLines: Partial<Record<FailureActCode, NonNullable<ReturnType<typeof assessLines>>>> = {};
  for (const code of FAILURE_ACTS) {
    const a = actions.find((x) => x.code === code);
    if (a) {
      failureLines[code] = {
        title: a.label,
        effectLabel: t('actions.confirm.effect'),
        effect: a.effect,
        notifiedLabel: t('actions.confirm.notified'),
        notified: a.notified,
        basisLabel: t('actions.confirm.legalBasis'),
        basis: a.legalBasis,
        confirm: t('common.confirm'),
        cancel: t('common.cancel'),
      };
    }
  }
  // «إنهاء النيابة» is taken beside each counsel of a party (lot 4ب), not in the bar.
  const barActions = actions.filter((a) => !a.code.startsWith('case.certificate.assess.') && !(FAILURE_ACTS as readonly string[]).includes(a.code) && a.code !== 'case.counsel.end' && a.code !== 'case.brief.serve' && !PANEL_ACTS.includes(a.code) && !PREPARATION_ACTS.includes(a.code) && !WRITTEN_ORDER_ACTS.includes(a.code) && !a.code.startsWith('case.investigation.') && !a.code.startsWith('case.expert.') && !(HEARING_ACT_CODES as readonly string[]).includes(a.code) && !(MINUTES_ACT_CODES as readonly string[]).includes(a.code));
  const endCounselAct = actions.find((a) => a.code === 'case.counsel.end');
  const courtSide = onCourtSide(context.subject, resource.snapshot);
  // The three acts of the exchange of briefs (lot 4ج), each only when the core listed it for this subject.
  const serveAct = actions.find((a) => a.code === 'case.brief.serve');
  const replyAct = actions.find((a) => a.code === 'case.order.reply-deadline');
  const readyAct = actions.find((a) => a.code === 'case.declare-ready');
  // The measures of investigation (lot 4د): the register for whoever may open the file, the acts of the section only when listed.
  const investigationActs = actions.filter((a) => a.code.startsWith('case.investigation.'));
  const orderAct = investigationActs.find((a) => a.code === 'case.investigation.order');
  const exchangeParties = serveAct || replyAct || orderAct || has('case.investigation.authorize-other-party') ? await exchangePartiesOf(context.subject, resource.snapshot) : null;
  const partyChoices: ExchangePartyChoice[] = (exchangeParties ?? []).map((p) => ({ id: p.id, name: p.name, sideLabel: t(`case.parties.side.${p.side}`), electronic: p.electronic }));
  const investigations = await investigationRegister(resource.snapshot.caseFileId, context.subject, resource.snapshot, { mode: context.mode, demoToolsEnabled: context.demoToolsEnabled, now: clock.now() });
  const roll = orderAct || has('case.expert.replace') ? ((await expertRoll(context.subject, resource.snapshot)) ?? []) : [];
  const ongoing = investigations?.find((r) => r.state === 'ONGOING') ?? null;
  const depositAct = investigationActs.find((a) => a.code === 'case.investigation.deposit');
  // Lot 4هـ: the rapporteur's two acts towards the expert, each only when the core listed it; what he may open to him.
  const transmitAct = actions.find((a) => a.code === 'case.expert.transmit-mission');
  const shortNoticeAct = actions.find((a) => a.code === 'case.expert.authorize-short-notice');
  const choice = transmitAct ? await missionChoice(context.subject, resource.snapshot, { mode: context.mode, demoToolsEnabled: context.demoToolsEnabled, now: clock.now() }) : null;
  // Lot 5أ: the briefs not served her conclusions may declare to mention (F4-22), and the ceiling of the days of a deposit
  // the order states (IR-22), each read only for whoever holds the act.
  const mentions = has('case.prosecution.conclusions') ? await mentionableBriefs(context.subject, resource.snapshot) : [];
  const depositDaysMax = orderAct ? ((await depositCeiling(clock.now()))?.amount ?? null) : null;
  const readyHearings = readyAct ? await readyHearingsOf(resource.snapshot, clock.now()) : [];
  const unservedBriefs = view.briefs.filter((b) => !b.served && !b.afterReady).map((b) => b.id);
  const assessAll = { served: assessLines('served'), refused: assessLines('refused'), failed: assessLines('failed') };
  const linesOf = (a: (typeof actions)[number]): ActButtonProps['lines'] => ({
    effectLabel: t('actions.confirm.effect'),
    effect: a.effect,
    notifiedLabel: t('actions.confirm.notified'),
    notified: a.notified,
    basisLabel: t('actions.confirm.legalBasis'),
    basis: a.legalBasis,
  });
  // The two acts of each party, for whoever holds them (the core listed them) and the parties a summons calls.
  const partyButtons = (partyId: string): ActButtonProps[] => {
    const party = summonsParties?.find((p) => p.id === partyId);
    if (!party || !summonsParties) return [];
    return actions
      .filter((a) => (PARTY_ACTS as readonly string[]).includes(a.code) && executorKind(a.code))
      .map((a) => ({
        caseFileId: resource.snapshot.caseFileId,
        code: a.code,
        kind: ACT_KINDS[a.code] ?? 'plain',
        label: a.label,
        dict: actDict,
        lines: linesOf(a),
        summonsParties,
        fixedPartyIds: [partyId],
        ...(a.code === 'case.service.order-channel' ? { channels: channelsFor([party]) } : {}),
      }));
  };
  const judgeProps = (code: string) =>
    code === 'case.rapporteur.confirm' && choices.proposedUserId
      ? { proposedUserId: choices.proposedUserId, ...(choices.proposedName ? { proposedName: choices.proposedName } : {}) }
      : code === 'case.rapporteur.assign-other'
        ? { judges: choices.others }
        : code === 'case.rapporteur.change'
          ? { judges: changeJudges }
          : {};

  // Lot 5ب: the presences and the decisions of the sitting, each as the server gives it to this subject.
  const sittingForm = await attendanceForm(context.subject, resource.snapshot, clock.now());
  const preview = await decisionPreview(context.subject, resource.snapshot, clock.now());
  const hearingActs: Partial<Record<(typeof HEARING_ACT_CODES)[number], HearingActView>> = {};
  for (const code of HEARING_ACT_CODES) {
    const a = actions.find((x) => x.code === code);
    if (a) hearingActs[code] = { label: a.label, lines: linesOf(a) };
  }
  const hearingDict = dictionary(context.locale, ['errors.', 'common.', 'case.act.', 'exchange.party.', 'hearingDecision.', 'attendance.', 'hearingResults.', 'filing.listSeparator']);

  // Lot 5ج: the minutes of the file, hearing after hearing, as the server gives them to this subject.
  const minutes = await minutesOf(context.subject, resource.snapshot, clock.now());
  const minutesActs: Partial<Record<(typeof MINUTES_ACT_CODES)[number], HearingActView>> = {};
  for (const code of MINUTES_ACT_CODES) {
    const a = actions.find((x) => x.code === code);
    if (a) minutesActs[code] = { label: a.label, lines: linesOf(a) };
  }
  const minutesDict = dictionary(context.locale, ['errors.', 'common.', 'case.act.secret', 'case.amount', 'case.claims.', 'case.parties.side.', 'exchange.party.', 'attendance.', 'documents.minutes.', 'hearingMinutes.']);

  // «الخط الزمني للتبادل» (lot 4ج): the reply limits and the month counter, as the file's limits state them.
  const now = clock.now();
  const exchangeLimits: ExchangeLimit[] = view.deadlines
    .filter((d) => d.ruleCode === 'REPLY')
    .map((d) => {
      const { key } = deadlineState(d.status, d.endsAt, now);
      return { id: d.id, party: d.party, untilText: t('exchange.timeline.until', { day: longDay(d.lastDay) }), stateText: t(`case.deadlines.state.${key}`), elapsed: key === 'elapsed' };
    });
  const monthLimit = view.deadlines.find((d) => d.ruleCode === 'RETURN_TO_HEARING');
  const exchangeMonth = monthLimit ? { day: longDay(monthLimit.lastDay), lapsed: monthLimit.endsAt.getTime() <= now.getTime() } : null;
  const showExchange = view.briefs.length > 0 || exchangeLimits.length > 0 || exchangeMonth !== null;


  // «سجل إجراءات التحقيق» and its acts (lot 4د), above the tabs: the register, the deposit panel of the party charged, and the
  // rapporteur's acts, each only when the core listed it for this subject.
  const caseFileId = resource.snapshot.caseFileId;
  const investigationAct = (code: string) => investigationActs.find((a) => a.code === code);
  const chargedId = ongoing?.depositPartyId ?? null;
  const investigationParties = partyChoices.map((p) => ({ id: p.id, name: p.name, sideLabel: p.sideLabel }));
  // Lot 4و: the challenge, the replacement, the report returned, the fees and the cashier's record, each when listed.
  const incidents = expertIncidentActs({
    t,
    dict: actDict,
    caseFileId,
    actions,
    linesOf,
    rows: investigations ?? [],
    parties: view.parties.map((p) => ({ id: p.id, name: p.displayName })),
    roll,
    snapshot: resource.snapshot,
    subject: context.subject,
    now: clock.now(),
  });
  const investigationSection =
    (investigations && investigations.length > 0) || orderAct ? (
      <>
        {depositAct && ongoing && ongoing.amountCents !== null ? (
          <InvestigationDepositPanel
            caseFileId={caseFileId}
            dict={actDict}
            amountCents={ongoing.amountCents}
            kindLabel={t(`investigations.kind.${ongoing.kind}`)}
            partyName={ongoing.depositPartyName ?? ''}
            lastDay={ongoing.depositLimitLastDay ? longDay(ongoing.depositLimitLastDay) : null}
            authorized={ongoing.otherDepositPartyName !== null}
          />
        ) : null}
        <InvestigationRegister t={t} caseId={caseFileId} rows={investigations ?? []} now={clock.now()} rowActs={incidents.rowActs} challengeActs={incidents.challengeActs}>
          {incidents.header}
          {orderAct ? <InvestigationActButton kind="order" caseFileId={caseFileId} label={orderAct.label} lines={linesOf(orderAct)} dict={actDict} depositDaysMax={depositDaysMax} parties={investigationParties} roll={roll.map((r) => ({ id: r.id, name: r.fullName, specialty: r.specialty, hasAccount: r.hasAccount }))} /> : null}
          {transmitAct && choice ? (
            <InvestigationActButton
              kind="transmit"
              caseFileId={caseFileId}
              label={transmitAct.label}
              lines={linesOf(transmitAct)}
              dict={actDict}
              documents={choice.documents.map((d) => ({ id: d.id, label: `${d.title ?? t(`case.docType.${d.docType}`)} (${formatMoroccoDate(d.depositedAt)})` }))}
              briefs={choice.briefs.map((b) => ({ id: b.id, label: t('investigations.transmit.brief', { kind: t(`briefs.kind.${b.kind}`), party: b.partyName }) }))}
            />
          ) : null}
          {shortNoticeAct ? <InvestigationActButton kind="shortNotice" caseFileId={caseFileId} label={shortNoticeAct.label} lines={linesOf(shortNoticeAct)} dict={actDict} /> : null}
          {(() => {
            const a = investigationAct('case.investigation.authorize-other-party');
            return a ? <InvestigationActButton kind="authorize" caseFileId={caseFileId} label={a.label} lines={linesOf(a)} dict={actDict} parties={investigationParties.filter((p) => p.id !== chargedId)} /> : null;
          })()}
          {(() => {
            const a = investigationAct('case.investigation.abandon');
            return a ? <InvestigationActButton kind="abandon" caseFileId={caseFileId} label={a.label} lines={linesOf(a)} dict={actDict} /> : null;
          })()}
          {(() => {
            const a = investigationAct('case.investigation.withdraw');
            return a ? <InvestigationActButton kind="withdraw" caseFileId={caseFileId} label={a.label} lines={linesOf(a)} dict={actDict} /> : null;
          })()}
          {(() => {
            const a = investigationAct('case.investigation.held');
            return a ? <InvestigationActButton kind="held" caseFileId={caseFileId} label={a.label} lines={linesOf(a)} dict={actDict} maxMb={SECURITY_POLICY.uploads.conclusionsMaxBytes / (1024 * 1024)} /> : null;
          })()}
        </InvestigationRegister>
      </>
    ) : null;

  // Lot 4ز: the file presented to the prosecution and the track of the plea of incompetence, each as the server gives it.
  const presentation = await presentationOf(context.subject, resource.snapshot, clock.now());
  const track = await incompetenceTrackOf(context.subject, resource.snapshot, clock.now());
  const prosecution = prosecutionActs({ t, dict: actDict, caseFileId, actions, linesOf, presentation, track, briefs: view.briefs });

  // Lot 4ح: the orders of the preparation as the server gives them, and the documents an original may be asked of.
  const preparation = await preparationOrdersOf(context.subject, resource.snapshot, clock.now());
  const preparationButtons = preparationActs({
    t,
    dict: actDict,
    caseFileId,
    actions,
    linesOf,
    parties: view.parties.map((p) => ({ id: p.id, name: p.displayName })),
    clientPartyIds: clientParties(context.subject, resource.snapshot).map((p) => p.partyId),
    briefs: view.briefs,
    originals: has('case.order.produce-original') ? await originalChoicesOf(context.subject, resource.snapshot) : [],
  });

  // Lot 4ك: the tools of the spaces, each only as the server gives it to this subject.
  const authContext = { mode: context.mode, demoToolsEnabled: context.demoToolsEnabled, now: clock.now() };
  const notes = await judgeNotesOf(context.subject, resource.snapshot, authContext);
  const writtenOrders = await writtenOrdersOf(context.subject, resource.snapshot);
  const giveAct = actions.find((a) => a.code === 'case.order.written');
  const recordAct = actions.find((a) => a.code === 'case.order.record-execution');
  const legalAid = await legalAidOf(context.subject, resource.snapshot);
  // The litigant's own space, as «الحساب الشخصي» knows it: the core's action on his own contact.
  const litigant = authorize(context.subject, 'litigant.verify-contact', { kind: 'own-contact', userId: context.subject.userId }, authContext).allowed;
  const calculates = authorize(context.subject, 'case.calculator.use', resource, authContext).allowed;
  const readsSheet = authorize(context.subject, 'case.hearing-sheet.view', resource, authContext).allowed;
  const downloads = authorize(context.subject, 'case.file.download', resource, authContext).allowed;
  const today = moroccoDay(clock.now());

  // The tabs of the subject's row in the table of the core (decision 93).
  const all: (TabItem & { id: CaseTab })[] = [
    { id: 'timeline', label: t('case.tabs.timeline'), content: <Timeline t={t} view={view} courtDegree={h.courtDegree} /> },
    {
      id: 'documents',
      label: t('case.tabs.documents'),
      content: (
        <>
          {showExchange ? <ExchangeTimeline t={t} briefs={view.briefs} courtSide={courtSide} limits={exchangeLimits} month={exchangeMonth} /> : null}
          <BriefsList
            t={t}
            caseId={view.header.id}
            briefs={view.briefs}
            courtSide={courtSide}
            {...(serveAct
              ? {
                  serve: (b: BriefView) => (
                    <ExchangeActButton
                      kind="serve"
                      caseFileId={resource.snapshot.caseFileId}
                      label={serveAct.label}
                      lines={linesOf(serveAct)}
                      dict={actDict}
                      briefId={b.id}
                      briefLine={t('exchange.serve.brief', { kind: t(`briefs.kind.${b.kind}`), party: b.partyName })}
                      parties={partyChoices.filter((p) => p.id !== b.partyId)}
                    />
                  ),
                }
              : {})}
          />
          {view.documents.length === 0 && view.briefs.length > 0 ? null : <Documents t={t} view={view} />}
        </>
      ),
    },
    // Called, not mounted: the buttons beside each party are part of the page's tree (lot 4و).
    { id: 'parties', label: t('case.tabs.parties'), content: Parties({ t, view, summonsParties, partyButtons, endCounsel: endCounselAct ? { lines: linesOf(endCounselAct), dict: actDict } : null }) },
    { id: 'claims', label: t('case.tabs.claims'), content: <Claims t={t} view={view} /> },
    { id: 'services', label: t('case.tabs.services'), content: <Services t={t} view={view} /> },
    { id: 'deadlines', label: t('case.tabs.deadlines'), content: <Deadlines t={t} view={view} now={clock.now()} /> },
    { id: 'payments', label: t('case.tabs.payments'), content: <Payments t={t} view={view} /> },
    { id: 'decisions', label: t('case.tabs.decisions'), content: <Decisions t={t} view={view} /> },
    {
      id: 'notifications',
      label: t('case.tabs.notifications'),
      content: (
        <>
          <NotificationList t={t} items={view.notifications.rows} emptyKey="case.notifications.empty" litigantHelp={litigant} />
          {view.notifications.total > view.notifications.rows.length ? (
            <p className="mt-4 text-sm">
              {t('case.notifications.more', { shown: view.notifications.rows.length, total: view.notifications.total })}{' '}
              <a href={`/notifications?file=${h.id}`}>{t('case.notifications.all')}</a>
            </p>
          ) : null}
        </>
      ),
    },
  ];
  const tabs: TabItem[] = all.filter((tab) => view.tabs.includes(tab.id));

  return (
    <Frame context={context}>
      <PageHeader title={t('screens.cases-:caseId')} kicker={t(`case.kind.${h.kind}`)}>
        <dl className="mt-4 grid gap-x-8 gap-y-2 sm:grid-cols-2 lg:grid-cols-3">
          <Fact label={t('case.header.number')}>
            <CaseNumber value={h.number} labelTemplate={numberLabel} />
          </Fact>
          <Fact label={t('case.header.nationalRef')}>
            <bdi className="ltr-run" dir="ltr">{h.nationalRef}</bdi>
          </Fact>
          <Fact label={t('case.header.court')}>{h.courtName}</Fact>
          <Fact label={t('case.header.panel')}>{h.panelName ?? '—'}</Fact>
          <Fact label={t('case.header.type')}>{h.caseType ? t(`case.type.${h.caseType}`) : t('case.type.unknown')}</Fact>
          <Fact label={t('case.header.status')}>
            {/* The study's wording for a file just registered: «مقيد، في انتظار تعيين القاضي المقرر». */}
            <strong>{h.status === 'REGISTERED' && h.rapporteurName === null ? t('case.status.awaitingRapporteur') : t(statusLabelKey(h.status as Parameters<typeof statusLabelKey>[0]))}</strong>
          </Fact>
          <Fact label={t('case.header.nextHearing')}>{h.nextHearing ? dateTime(t, h.nextHearing) : t('case.header.noHearing')}</Fact>
          <Fact label={t('case.header.rapporteur')}>{h.rapporteurName ?? t('case.header.noRapporteur')}</Fact>
          {h.indicative ? (
            <Fact label={t('case.indicative.title')}>
              <IndicativeDeadline t={t} value={h.indicative} titled={false} />
            </Fact>
          ) : null}
        </dl>
      </PageHeader>
      <PreliminaryReview t={t} review={review} numberLabel={numberLabel} partyName={(id) => view.parties.find((p) => p.id === id)?.displayName ?? null} />
      {view.notes.length > 0 ? (
        <section aria-labelledby="notes-title" className="card mb-8 px-5 py-5">
          <h2 id="notes-title" className="text-xl">{t('case.notes.title')}</h2>
          <ul className="mt-3 space-y-3">
            {view.notes.map((n) => (
              <li key={n.id} className="border-t border-line pt-3">
                <p className="text-sm text-text-muted">
                  {t(`registry.note.reasons.${n.reason}`)} — {dateTime(t, n.createdAt)}
                </p>
                <p className="mt-1 whitespace-pre-line">{n.text}</p>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {assessAll.served && assessAll.refused && assessAll.failed ? (
        <CertificatesToAssess rows={certificates} caseFileId={resource.snapshot.caseFileId} lines={{ served: assessAll.served, refused: assessAll.refused, failed: assessAll.failed }} t={t} dict={actDict} />
      ) : null}
      <FormerHearingCertificates rows={formerHearing} caseFileId={resource.snapshot.caseFileId} t={t} />
      <CertificateNotes rows={certificateNotes} t={t} />
      <FailedServiceParties rows={failedParties} caseFileId={resource.snapshot.caseFileId} lines={failureLines} t={t} dict={actDict} />
      <HearingActsSection t={t} dict={hearingDict} caseFileId={resource.snapshot.caseFileId} acts={hearingActs} form={sittingForm} preview={preview} />
      <MinutesSection t={t} dict={minutesDict} caseFileId={resource.snapshot.caseFileId} views={minutes} acts={minutesActs} />
      <HearingResults t={t} results={view.hearings} />
      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="min-w-0">
          {litigant ? <LitigantStagePanel t={t} status={h.status} /> : null}
          <LegalAidPanel t={t} grants={legalAid} />
          <IncompetencePanel t={t} caseFileId={caseFileId} track={track} now={clock.now()} buttons={prosecution.incompetenceButtons} />
          <PresentationPanel t={t} caseFileId={caseFileId} presentation={presentation} now={clock.now()} buttons={prosecution.presentationButtons} />
          <PreparationOrdersPanel
            t={t}
            caseFileId={caseFileId}
            requests={preparation.requests}
            orders={preparation.orders}
            courtSide={courtSide}
            now={clock.now()}
            requestButtons={preparationButtons.ofRequest}
            orderButtons={preparationButtons.ofOrder}
          />
          <WrittenOrdersPanel
            t={t}
            caseFileId={caseFileId}
            courtDegree={h.courtDegree}
            orders={writtenOrders}
            giveButton={
              giveAct ? (
                <WrittenOrderWindow
                  caseFileId={caseFileId}
                  label={giveAct.label}
                  lines={linesOf(giveAct)}
                  dict={actDict}
                  data={{ number: `${String(h.number.number)}/${String(h.number.code)}/${String(h.number.year)}`, court: h.courtName, hearing: h.nextHearing ? dateTime(t, h.nextHearing) : null }}
                  parties={view.parties.map((p) => ({ id: p.id, name: p.displayName }))}
                />
              ) : null
            }
            recordButton={(order) =>
              recordAct ? (
                <SignedActWindow
                  caseFileId={caseFileId}
                  code="case.order.record-execution"
                  target={order.id}
                  testId="case.order.record-execution"
                  label={recordAct.label}
                  lines={linesOf(recordAct)}
                  dict={actDict}
                  fixed={{ orderId: order.id }}
                  fields={[
                    { kind: 'radio', name: 'outcome', label: t('writtenOrders.record.outcome'), missing: t('writtenOrders.record.outcomeMissing'), choices: (['EXECUTED', 'IMPOSSIBLE'] as const).map((value) => ({ value, label: t(`writtenOrders.record.${value}`) })) },
                    { kind: 'date', name: 'on', label: t('writtenOrders.record.on'), missing: t('writtenOrders.record.onMissing'), min: moroccoDay(order.orderedAt), max: today },
                    { kind: 'textarea', name: 'note', label: t('writtenOrders.record.note'), missing: t('writtenOrders.record.noteMissing'), max: 2000 },
                  ]}
                />
              ) : null
            }
          />
          {investigationSection}
          <Tabs items={tabs} label={t('case.tabs.label')} />
          {notes?.unreadable ? (
            <section aria-labelledby="judge-notes-title" data-testid="judge-notes" className="card mt-8 px-5 py-5">
              <h2 id="judge-notes-title" className="text-xl">{t('judgeNotes.title')}</h2>
              <p className="mt-2">{t('judgeNotes.unreadable')}</p>
            </section>
          ) : notes ? (
            <JudgeNotesPanel
              caseFileId={caseFileId}
              initialText={notes.text}
              initialRevision={notes.revision}
              savedLabel={notes.updatedAt ? t('judgeNotes.lastSaved', { date: dateTime(t, notes.updatedAt) }) : t('judgeNotes.never')}
              dict={actDict}
            />
          ) : null}
          {readsSheet ? (
            <p className="mt-4">
              <a href={`/cases/${caseFileId}/hearing-sheet`} className={buttonClass('secondary', 'no-underline')}>{t('case.hearingSheet.link')}</a>
            </p>
          ) : null}
          {calculates ? (
            <p className="mt-4">
              <a href={`/cases/${caseFileId}/calculator`} className={buttonClass('secondary', 'no-underline')}>{t('calculator.link')}</a>
            </p>
          ) : null}
          {downloads ? <FileDownloadCard t={t} caseFileId={caseFileId} /> : null}
        </div>
        <aside aria-labelledby="actions-title" className="card h-fit px-5 py-5">
          <h2 id="actions-title" className="text-xl">{t('case.actions.title')}</h2>
          <p className="mt-2 text-sm text-text-muted">{t('case.actions.intro')}</p>
          {barActions.length === 0 && preparationButtons.bar.length === 0 ? (
            <p className="mt-4">{t('case.actions.empty')}</p>
          ) : (
            <ul className="mt-4 space-y-4">
              {preparationButtons.bar.map((button, index) => (
                <li key={index} className="border-t border-line pt-3">{button}</li>
              ))}
              {barActions.map((a) => (
                <li key={a.code} className="border-t border-line pt-3">
                  {addressOptions && (a.code === 'case.address.change-notice' || a.code === 'case.address.elect') ? (
                    <AddressActButton
                      kind={a.code === 'case.address.elect' ? 'elect' : 'change'}
                      caseFileId={caseFileId}
                      label={a.label}
                      lines={linesOf(a)}
                      dict={actDict}
                      options={addressOptions}
                    />
                  ) : ACT_PAGES[a.code] ? (
                    <div>
                      <a href={`/cases/${resource.snapshot.caseFileId}/${ACT_PAGES[a.code] ?? ''}`} className={buttonClass('secondary', 'no-underline')}>{a.label}</a>
                    </div>
                  ) : a.code === 'case.order.reply-deadline' ? (
                    <ExchangeActButton kind="reply" caseFileId={resource.snapshot.caseFileId} label={a.label} lines={linesOf(a)} dict={actDict} parties={partyChoices} />
                  ) : a.code === 'case.declare-ready' ? (
                    <ExchangeActButton
                      kind="ready"
                      caseFileId={resource.snapshot.caseFileId}
                      label={a.label}
                      lines={linesOf(a)}
                      dict={actDict}
                      unserved={unservedBriefs}
                      hearings={readyHearings.map((h) => ({ id: h.id, label: dateTime(t, h.startsAt), room: h.room, current: h.current }))}
                    />
                  ) : ACT_KINDS[a.code] && executorKind(a.code) && (a.code !== 'case.rapporteur.confirm' || choices.proposedUserId) ? (
                    <CaseActionButton
                      caseFileId={resource.snapshot.caseFileId}
                      code={a.code}
                      kind={ACT_KINDS[a.code] ?? 'plain'}
                      label={a.label}
                      dict={actDict}
                      {...judgeProps(a.code)}
                      {...(a.code === 'case.order.cure-defects' && cure
                        ? {
                            readyText: cure.text,
                            addressees: cure.addressees,
                            readyParts: cure.parts,
                            defaultGrounds: cure.defaultGrounds,
                            groundArticles: cure.groundArticles,
                            priorArticles: cure.priorArticles,
                            fallbackArticles: cure.fallbackArticles,
                          }
                        : {})}
                      {...(a.code === 'case.hearing.set' ? hearingProps : {})}
                      {...summonsProps(a.code)}
                      {...(a.code === 'case.prosecution.refer' ? { referralGrounds } : {})}
                      {...(a.code === 'case.prosecution.conclusions'
                        ? {
                            uploadNotice: t('case.prosecution.uploadNotice'),
                            mentions: mentions.map((b) => ({ id: b.id, label: t('case.prosecution.mentions.brief', { kind: t(`briefs.kind.${b.kind}`), party: b.partyName, date: formatMoroccoDate(b.filedAt) }) })),
                          }
                        : {})}
                      {...(a.code === 'case.envelopes.dispatch' ? { dispatchEnvelopes } : {})}
                      {...(a.code === 'case.bailiff.designate' ? { bailiffs } : {})}
                      lines={linesOf(a)}
                    />
                  ) : (
                  <details>
                    <summary className="cursor-pointer font-semibold">{a.label}</summary>
                    <dl className="mt-2 space-y-1.5 text-sm">
                      {a.effect ? (
                        <div>
                          <dt className="font-semibold">{t('actions.confirm.effect')}</dt>
                          <dd>{a.effect}</dd>
                        </div>
                      ) : (
                        <div>
                          <dd>{t('case.actions.access')}</dd>
                        </div>
                      )}
                      {a.notified ? (
                        <div>
                          <dt className="font-semibold">{t('actions.confirm.notified')}</dt>
                          <dd>{a.notified}</dd>
                        </div>
                      ) : null}
                      <div>
                        <dt className="font-semibold">{t('actions.confirm.legalBasis')}</dt>
                        <dd>{a.legalBasis}</dd>
                      </div>
                      {a.signature ? <dd className="text-text-muted">{t('case.actions.signature')}</dd> : null}
                      {a.awaited ? <dd className="text-text-muted">{t('case.actions.awaited')}</dd> : null}
                    </dl>
                  </details>
                  )}
                </li>
              ))}
            </ul>
          )}
          {preparesBriefs ? (
            <p className="mt-4">
              <a href={`/cases/${caseFileId}/briefs/new`} className={buttonClass('secondary', 'no-underline')}>{t('briefs.prepare.link')}</a>
            </p>
          ) : null}
        </aside>
      </div>
    </Frame>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-sm text-text-muted">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function Empty({ text }: { text: string }) {
  return <EmptyState text={text} />;
}

function Timeline({ t, view, courtDegree }: { t: Translator; view: CaseView; courtDegree: 'FIRST_INSTANCE' | 'APPEAL' }) {
  if (view.timeline.length === 0) return <Empty text={t('case.timeline.empty')} />;
  return (
    <TableFrame label={t('case.tabs.timeline')}>
      <table className={TABLE.table}>
        <caption className="sr-only">{t('case.tabs.timeline')}</caption>
        <thead>
          <tr className={TABLE.headRow}>
            <th scope="col" className={TABLE.th}>{t('case.timeline.columns.date')}</th>
            <th scope="col" className={TABLE.th}>{t('case.timeline.columns.act')}</th>
            <th scope="col" className={TABLE.th}>{t('case.timeline.columns.by')}</th>
            <th scope="col" className={TABLE.th}>{t('case.timeline.columns.basis')}</th>
          </tr>
        </thead>
        <tbody>
          {view.timeline.map((e) => (
            <tr key={e.seq} className={TABLE.row}>
              <td className={TABLE.td}>{dateTime(t, e.occurredAt)}</td>
              <th scope="row" className={TABLE.rowHeader}>{e.referrals === 0 ? t('case.timeline.event.case.referrals.none') : timelineLabel(t, e.action, e.detailAction)}</th>
              <td className={TABLE.td}>{e.actorRole ? t(roleLabelKey(e.actorRole as RoleCode, courtDegree)) : t('case.timeline.system')}</td>
              <td className={TABLE.td}>{e.articles.length > 0 ? basisText(t, e.articles) : t('case.timeline.noBasis')}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableFrame>
  );
}

function timelineLabel(t: Translator, action: string, detailAction: string | null): string {
  if (action === 'case.transition.recorded' && detailAction) return t(`actions.${detailAction}.label`);
  const key = `case.timeline.event.${action}`;
  const text = t(key);
  return text === key ? t('case.timeline.event.other') : text;
}

function basisText(t: Translator, articles: readonly number[]): string {
  const list = articles.join(t('actions.basis.articleSeparator'));
  const key = articles.length === 1 ? 'actions.basis.article' : articles.length === 2 ? 'actions.basis.articles.two' : 'actions.basis.articles.many';
  return t(key, { articles: list });
}

function Documents({ t, view }: { t: Translator; view: CaseView }) {
  if (view.documents.length === 0) return <Empty text={t('case.documents.empty')} />;
  const verifyLabels = {
    button: t('case.documents.verify.button'),
    checking: t('case.documents.verify.checking'),
    valid: t('case.documents.verify.valid'),
    changed: t('case.documents.verify.changed'),
    invalid: t('case.documents.verify.invalid'),
    none: t('case.documents.verify.none'),
    failed: t('case.documents.verify.failed'),
  };
  // «شهادة توقيع» comes right after the document it attests, and names it (decision 72).
  const titleOf = (d: CaseView['documents'][number]) => d.title ?? t(`case.docType.${d.docType}`);
  const attested = (d: CaseView['documents'][number]) => {
    const target = d.attestsDocumentId ? view.documents.find((o) => o.id === d.attestsDocumentId) : undefined;
    return target ? titleOf(target) : null;
  };
  return (
    <TableFrame label={t('case.tabs.documents')}>
      <table className={TABLE.table}>
        <caption className="sr-only">{t('case.tabs.documents')}</caption>
        <thead>
          <tr className={TABLE.headRow}>
            <th scope="col" className={TABLE.th}>{t('case.documents.columns.document')}</th>
            <th scope="col" className={TABLE.th}>{t('case.documents.columns.nature')}</th>
            <th scope="col" className={TABLE.th}>{t('case.documents.columns.channel')}</th>
            <th scope="col" className={TABLE.th}>{t('case.documents.columns.depositor')}</th>
            <th scope="col" className={TABLE.th}>{t('case.documents.columns.date')}</th>
            <th scope="col" className={TABLE.th}>{t('case.documents.columns.signatures')}</th>
            <th scope="col" className={TABLE.th}>{t('case.documents.columns.actions')}</th>
          </tr>
        </thead>
        <tbody>
          {view.documents.map((d) => (
            <tr key={d.id} className={TABLE.row}>
              <th scope="row" className={TABLE.rowHeader}>
                {titleOf(d)}
                {d.withdrawn ? <p className="mt-1 font-normal text-text-muted">{t('case.documents.withdrawn')}</p> : null}
                {attested(d) ? <p className="mt-1 font-normal text-text-muted">{t('case.documents.attests', { document: attested(d) ?? '' })}</p> : null}
              </th>
              <td className={TABLE.td}>{d.declaredNature ? t(`case.nature.${d.declaredNature}`) : t('case.nature.none')}</td>
              <td className={TABLE.td}>{t(`case.channel.${d.channel}`)}</td>
              <td className={TABLE.td}>{d.generated ? t('case.documents.generated') : (d.depositor ?? '—')}</td>
              <td className={TABLE.td}>{dateTime(t, d.depositedAt)}</td>
              <td className={TABLE.td}>
                {d.signatures === 0 ? (
                  t('case.documents.noSignature')
                ) : (
                  <>
                    {t('case.documents.signatures', { count: d.signatures })}
                    {d.simulated || d.simulatedSignature ? <span className="ms-2 border border-line-strong px-1.5 text-sm">{t('case.documents.simulatedStamp')}</span> : null}
                  </>
                )}
              </td>
              <td className={TABLE.td}>
                <a href={`/api/v1/cases/${view.header.id}/documents/${d.id}/file`}>{t('case.documents.download')}</a>
                {d.signatures > 0 ? (
                  <div className="mt-2">
                    <VerifySignatures caseId={view.header.id} documentId={d.id} labels={verifyLabels} />
                  </div>
                ) : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableFrame>
  );
}

/**
 * «الأطراف»: each party, and to the court's side the channel of its next summons, a party served electronically
 * marked by colour and words (conception row ت-186); beside it, for the rapporteur, «إعادة الاستدعاء» and
 * «الأمر بالتبليغ بطريقة أخرى» for that party alone (plan decision 7).
 */
function Parties({
  t,
  view,
  summonsParties,
  partyButtons,
  endCounsel,
}: {
  t: Translator;
  view: CaseView;
  summonsParties: readonly SummonsPartyChoice[] | null;
  partyButtons: (partyId: string) => ActButtonProps[];
  /** «إنهاء النيابة» beside each counsel, for the rapporteur who holds it (lot 4ب) */
  endCounsel: { lines: ActButtonProps['lines']; dict: ActButtonProps['dict'] } | null;
}) {
  if (view.parties.length === 0) return <Empty text={t('case.parties.empty')} />;
  return (
    <ul className="space-y-4">
      {view.parties.map((p) => {
        const summoned = summonsParties?.find((s) => s.id === p.id);
        const buttons = partyButtons(p.id);
        return (
        <li key={p.id} className="card px-5 py-4">
          <h3 id={`party-${p.id}`} className="text-lg">
            {p.displayName} <span className="text-base font-normal text-text-muted">— {t(`case.parties.side.${p.side}`)}</span>
            {summoned?.channel === 'ELECTRONIC' ? (
              <span className="ms-2 inline-block rounded border-2 border-success px-2 align-middle text-sm font-semibold text-success">{t('case.parties.electronic')}</span>
            ) : null}
          </h3>
          {summoned ? <p className="mt-1 text-sm text-text-muted">{t('case.parties.channel', { channel: summoned.channelLabel })}</p> : null}
          <dl className="mt-2 grid gap-x-8 gap-y-1.5 text-sm sm:grid-cols-2">
            {p.quality ? <Fact label={t('case.parties.quality')}>{p.quality}</Fact> : null}
            <Fact label={t('case.parties.kind.' + p.personKind)}>{p.legalForm ?? '—'}</Fact>
            {p.legalRepresentative ? <Fact label={t('case.parties.representative')}>{p.legalRepresentative}</Fact> : null}
            <Fact label={t('case.parties.counsel')}>{p.counsel.length > 0 ? p.counsel.join(t('actions.basis.articleSeparator')) : t('case.parties.noCounsel')}</Fact>
            <Fact label={t('case.parties.addresses')}>
              <ul>
                {p.addresses.map((a, i) => (
                  <li key={i}>
                    {t(`case.parties.address.${a.kind}`)}: {a.value} ({t(`case.parties.source.${a.source}`)})
                  </li>
                ))}
              </ul>
            </Fact>
          </dl>
          {p.deemedServed ? <p className="mt-2 text-sm font-semibold">{t('case.parties.deemedServed')}</p> : null}
          <p className="mt-2 text-sm">
            {p.eServiceAcceptedAt ? t('case.parties.eService.accepted', { date: formatMoroccoDate(p.eServiceAcceptedAt) }) : t('case.parties.eService.not')}
          </p>
          {view.appearances.some((a) => a.partyId === p.id) ? (
            <details className="mt-3 border-t border-line pt-3 text-sm">
              <summary className="cursor-pointer font-semibold">{t('case.appearances.title')}</summary>
              <ul className="mt-2 space-y-3">
                {view.appearances
                  .filter((a) => a.partyId === p.id)
                  .map((a) => (
                    <li key={a.representationId}>
                      <p className="text-text-muted">
                        {t('case.appearances.by', { lawyer: a.lawyer, date: formatMoroccoDate(a.filedAt) })}
                        {a.ended ? ` — ${t('case.appearances.ended')}` : ''}
                      </p>
                      <p className="mt-1 whitespace-pre-line">{a.powerText}</p>
                    </li>
                  ))}
              </ul>
            </details>
          ) : null}
          {endCounsel && p.representations.length > 0 ? (
            <div role="group" aria-label={`${t('case.counselEnd.group')}: ${p.displayName}`} className="mt-3 flex flex-wrap gap-3 border-t border-line pt-3">
              {p.representations.map((r) => (
                <div key={r.id}>
                  <EndCounselButton caseFileId={view.header.id} representationId={r.id} lawyer={r.lawyer} lines={endCounsel.lines} dict={endCounsel.dict} />
                </div>
              ))}
            </div>
          ) : null}
          {buttons.length > 0 ? (
            <div role="group" aria-label={`${t('case.parties.actions')}: ${p.displayName}`} className="mt-3 flex flex-wrap gap-3 border-t border-line pt-3">
              {buttons.map((b) => (
                <div key={b.code}>
                  <CaseActionButton {...b} />
                </div>
              ))}
            </div>
          ) : null}
        </li>
        );
      })}
    </ul>
  );
}

function Claims({ t, view }: { t: Translator; view: CaseView }) {
  return (
    <div className="space-y-6">
      {(['PRINCIPAL', 'COUNTER', 'INCIDENTAL'] as const).map((category) => {
        const claims = view.claims.filter((c) => c.category === category);
        return (
          <section key={category} aria-labelledby={`claims-${category}`}>
            <h3 id={`claims-${category}`} className="mb-2 text-lg">{t(`case.claims.category.${category}`)}</h3>
            {claims.length === 0 ? (
              <Empty text={t('case.claims.empty')} />
            ) : (
              <TableFrame label={t(`case.claims.category.${category}`)}>
                <table className={TABLE.table}>
                  <thead>
                    <tr className={TABLE.headRow}>
                      <th scope="col" className={TABLE.th}>{t('case.claims.columns.nature')}</th>
                      <th scope="col" className={TABLE.th}>{t('case.claims.columns.amount')}</th>
                      <th scope="col" className={TABLE.th}>{t('case.claims.columns.party')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {claims.map((c) => (
                      <tr key={c.id} className={TABLE.row}>
                        <th scope="row" className={TABLE.rowHeader}>{t(`case.claims.nature.${c.nature}`)}</th>
                        <td className={TABLE.td}>{c.amountCents === null ? t('case.claims.noAmount') : dirhams(t, c.amountCents)}</td>
                        <td className={TABLE.td}>{c.parties.length > 0 ? c.parties.join(t('filing.listSeparator')) : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableFrame>
            )}
          </section>
        );
      })}
    </div>
  );
}

function Services({ t, view }: { t: Translator; view: CaseView }) {
  if (view.services.length === 0) return <Empty text={t('case.services.empty')} />;
  return (
    <TableFrame label={t('case.tabs.services')}>
      <table className={TABLE.table}>
        <caption className="sr-only">{t('case.tabs.services')}</caption>
        <thead>
          <tr className={TABLE.headRow}>
            <th scope="col" className={TABLE.th}>{t('case.services.columns.party')}</th>
            <th scope="col" className={TABLE.th}>{t('case.services.columns.purpose')}</th>
            <th scope="col" className={TABLE.th}>{t('case.services.columns.channel')}</th>
            <th scope="col" className={TABLE.th}>{t('case.services.columns.status')}</th>
            <th scope="col" className={TABLE.th}>{t('case.services.columns.date')}</th>
            <th scope="col" className={TABLE.th}>{t('case.services.columns.proof')}</th>
          </tr>
        </thead>
        <tbody>
          {view.services.map((s) => (
            <tr key={s.id} className={TABLE.row}>
              <th scope="row" className={TABLE.rowHeader}>{s.party}</th>
              <td className={TABLE.td}>{t(`case.services.purpose.${s.purpose}`)}</td>
              <td className={TABLE.td}>{t(`case.services.channel.${s.channel}`)}</td>
              <td className={TABLE.td}>{t(`case.services.status.${s.status}`)}</td>
              <td className={TABLE.td}>
                {s.servedAt ? dateTime(t, s.servedAt) : s.dispatchedAt ? dateTime(t, s.dispatchedAt) : '—'}
                {s.deemedServedAt ? <p className="mt-1 text-sm">{t('case.services.deemed', { date: formatMoroccoDate(s.deemedServedAt) })}</p> : null}
              </td>
              <td className={TABLE.td}>
                {s.proof ? t(`case.services.proof.${s.proof}`) : t('case.services.proof.none')}
                {s.proof === 'RECEIPT_NOTICE' && s.servedAt ? <p className="mt-1 text-sm">{dateTime(t, s.servedAt)}</p> : null}
                {s.proof === 'RECEIPT_NOTICE' && s.receiptProvisional ? <ProvisionalMark text={t('common.provisionalValue')} /> : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableFrame>
  );
}

function Deadlines({ t, view, now }: { t: Translator; view: CaseView; now: Date }) {
  if (view.deadlines.length === 0) return <Empty text={t('case.deadlines.empty')} />;
  return (
    <TableFrame label={t('case.tabs.deadlines')}>
      <table className={TABLE.table}>
        <caption className="sr-only">{t('case.tabs.deadlines')}</caption>
        <thead>
          <tr className={TABLE.headRow}>
            <th scope="col" className={TABLE.th}>{t('case.deadlines.columns.deadline')}</th>
            <th scope="col" className={TABLE.th}>{t('case.deadlines.columns.party')}</th>
            <th scope="col" className={TABLE.th}>{t('case.deadlines.columns.start')}</th>
            <th scope="col" className={TABLE.th}>{t('case.deadlines.columns.state')}</th>
          </tr>
        </thead>
        <tbody>
          {view.deadlines.map((d) => {
            const { state, key } = deadlineState(d.status, d.endsAt, now);
            return (
              <tr key={d.id} className={TABLE.row}>
                <th scope="row" className={TABLE.rowHeader}>
                  {t(`case.deadlines.rule.${d.ruleCode}`)}
                  {d.articles.length > 0 ? <p className="mt-1 font-normal text-text-muted">{basisText(t, d.articles)}</p> : null}
                  {d.startsFrom ? <p className="mt-1 font-normal text-text-muted">{t('case.deadlines.runsFrom', { event: t(`case.deadlines.start.${d.startsFrom}`) })}</p> : null}
                  {d.effectOnExpiry ? <p className="mt-1 font-normal text-text-muted">{t('case.deadlines.onExpiry', { effect: t(`case.deadlines.effect.${d.effectOnExpiry}`) })}</p> : null}
                  {d.uncertain ? <p className="mt-1 font-normal text-approaching">{t('case.deadlines.uncertain')}</p> : null}
                  {d.courtDecides ? <p className="mt-1 font-normal text-approaching">{t('case.deadlines.courtDecides')}</p> : null}
                  <LimitExplanation t={t} explanation={d.explanation} />
                </th>
                <td className={TABLE.td}>{d.party ?? t('case.deadlines.file')}</td>
                <td className={TABLE.td}>{dateTime(t, d.startsAt)}</td>
                <td className={TABLE.td}>
                  <DeadlineCounter
                    state={state}
                    stateLabel={t(`case.deadlines.state.${key}`)}
                    untilText={key === 'elapsed' ? t('case.deadlines.elapsedOn', { date: longDay(d.lastDay) }) : t('case.deadlines.until', { date: longDay(d.lastDay) })}
                  />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </TableFrame>
  );
}

function Payments({ t, view }: { t: Translator; view: CaseView }) {
  const { fees, payments, treasury } = view.payments;
  return (
    <div className="space-y-6">
      <section aria-labelledby="fees-title">
        <h3 id="fees-title" className="mb-2 text-lg">{t('case.payments.fees')}</h3>
        {fees.length === 0 ? (
          <Empty text={t('case.payments.empty')} />
        ) : (
          <ul className="space-y-1">
            {fees.map((f) => (
              <li key={f.id}>
                {t(`case.payments.filing.${f.filing}`)}: <strong>{dirhams(t, f.totalCents)}</strong> — {dateTime(t, f.assessedAt)}
                {f.uncertain ? <span className="ms-2 text-approaching">{t('case.deadlines.uncertain')}</span> : null}
              </li>
            ))}
          </ul>
        )}
      </section>
      <section aria-labelledby="payments-title">
        <h3 id="payments-title" className="mb-2 text-lg">{t('case.payments.payments')}</h3>
        {payments.length === 0 ? (
          <Empty text={t('case.payments.empty')} />
        ) : (
          <TableFrame label={t('case.payments.payments')}>
            <table className={TABLE.table}>
              <thead>
                <tr className={TABLE.headRow}>
                  <th scope="col" className={TABLE.th}>{t('case.payments.columns.purpose')}</th>
                  <th scope="col" className={TABLE.th}>{t('case.payments.columns.amount')}</th>
                  <th scope="col" className={TABLE.th}>{t('case.payments.columns.status')}</th>
                  <th scope="col" className={TABLE.th}>{t('case.payments.columns.reference')}</th>
                  <th scope="col" className={TABLE.th}>{t('case.payments.columns.date')}</th>
                </tr>
              </thead>
              <tbody>
                {payments.map((p) => (
                  <tr key={p.id} className={TABLE.row}>
                    <th scope="row" className={TABLE.rowHeader}>{t(`case.payments.purpose.${p.purpose}`)}</th>
                    <td className={TABLE.td}>
                      {dirhams(t, p.amountCents)}
                      {p.uncertain ? <ProvisionalMark text={t('common.provisionalValue')} /> : null}
                    </td>
                    <td className={TABLE.td}>{t(`case.payments.status.${p.status}`)}</td>
                    <td className={TABLE.td}>
                      <bdi dir="ltr">{p.operationRef}</bdi>
                    </td>
                    <td className={TABLE.td}>{dateTime(t, p.paidAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableFrame>
        )}
      </section>
      <section aria-labelledby="treasury-title">
        <h3 id="treasury-title" className="mb-2 text-lg">{t('case.payments.treasury')}</h3>
        {treasury.length === 0 ? (
          <Empty text={t('case.payments.empty')} />
        ) : (
          <ul className="space-y-1">
            {treasury.map((e) => (
              <li key={e.id}>
                {t(`case.payments.direction.${e.direction}`)} — {t(`case.payments.purpose.${e.purpose}`)}: <strong>{dirhams(t, e.amountCents)}</strong>
                {e.uncertain ? <ProvisionalMark text={t('common.provisionalValue')} /> : null} — {dateTime(t, e.at)}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function Decisions({ t, view }: { t: Translator; view: CaseView }) {
  if (view.decisions.length === 0) return <Empty text={t('case.decisions.empty')} />;
  return (
    <TableFrame label={t('case.tabs.decisions')}>
      <table className={TABLE.table}>
        <caption className="sr-only">{t('case.tabs.decisions')}</caption>
        <thead>
          <tr className={TABLE.headRow}>
            <th scope="col" className={TABLE.th}>{t('case.decisions.columns.decision')}</th>
            <th scope="col" className={TABLE.th}>{t('case.decisions.columns.issued')}</th>
            <th scope="col" className={TABLE.th}>{t('case.decisions.columns.pronounced')}</th>
            <th scope="col" className={TABLE.th}>{t('case.decisions.columns.final')}</th>
          </tr>
        </thead>
        <tbody>
          {view.decisions.map((d) => (
            <tr key={d.id} className={TABLE.row}>
              <th scope="row" className={TABLE.rowHeader}>
                {t(`case.decisions.kind.${d.kind}`)} — {t(`case.decisions.subject.${d.subjectCode}`)}
              </th>
              <td className={TABLE.td}>{dateTime(t, d.issuedAt)}</td>
              <td className={TABLE.td}>{d.pronouncedAt ? dateTime(t, d.pronouncedAt) : t('case.decisions.notPronounced')}</td>
              <td className={TABLE.td}>{d.final ? t('case.decisions.final') : t('case.decisions.notFinal')}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableFrame>
  );
}
