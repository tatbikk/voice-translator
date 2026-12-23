import type { Metadata } from 'next';
import { ACTIONS, SECURITY_POLICY, SUMMARY_SECTIONS, formatMoroccoDate, resolveLegalBasis } from '@mahkama/core';
import { ProposalCard, type ProposalCardView, type ProposalLabels } from '@/components/ai/ProposalCard';
import { SummaryRequestForm } from '@/components/ai/SummaryRequestForm';
import { dateTime } from '@/components/case/format';
import { Frame } from '@/components/shell/Frames';
import { legalBasisText } from '@/components/shell/legal-basis-text';
import { CaseNumber } from '@/components/ui/CaseNumber';
import { PageHeader } from '@/components/ui/PageHeader';
import { dictionary } from '@/i18n/dictionary';
import { translator, type Translator } from '@/i18n/translate';
import { synthesisView, type SummaryProposal } from '@/server/ai/summary';
import type { SummarySource } from '@/server/ai/sources';
import { caseResource } from '@/server/cases/resources';
import { caseView } from '@/server/cases/view';
import { clock } from '@/server/clock';
import { screenMetadata } from '@/server/page-metadata';
import { requirePage } from '@/server/permissions/guard';

export const generateMetadata = (): Promise<Metadata> => screenMetadata('screens.cases-:caseId-synthesis');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const kindName = (t: Translator, what: string) => t(what === 'APPLICATION' ? 'case.docType.APPLICATION' : `briefs.kind.${what}`);

function sourceLabel(t: Translator, source: SummarySource): string {
  const params = { kind: kindName(t, source.what), party: source.partyName, date: formatMoroccoDate(source.filedAt) };
  return t(source.partyName ? 'synthesis.source' : 'synthesis.sourceNoParty', params);
}

function cardOf(t: Translator, proposal: SummaryProposal, offered: readonly SummarySource[]): ProposalCardView {
  const { output } = proposal;
  const blocks =
    output &&
    proposal.sources.map((source, i) => {
      const listed = offered.find((s) => s.kind === source.kind && s.id === source.id);
      return {
        key: source.id,
        title: listed ? sourceLabel(t, listed) : kindName(t, source.what),
        paragraphs: source.paragraphs,
        block: output.sources[i] ?? { facts: [], grounds: [], exhibits: [], requests: [] },
      };
    });
  const { closedAt, status } = proposal;
  return {
    id: proposal.id,
    status: proposal.status,
    closedLine: closedAt && (status === 'ACCEPTED' || status === 'EDITED') ? t(`synthesis.status.${status}`, { when: dateTime(t, closedAt) }) : null,
    meta: t('synthesis.meta', { provider: t(`ai.provider.${proposal.provider}`), model: `\u2066${proposal.model}\u2069` }),
    changed: proposal.changed,
    blocks,
  };
}

// «المذكرة التركيبية» of a file (conception, lines 45 and 57; ت-026; lot 8ب, decision 303): a working tool of the judge who holds the
// file. The documents are chosen by their identifiers; what a model proposes is shown beside the paragraphs it names, to him alone.
export default async function SynthesisPage({ params }: { params: Promise<{ caseId: string }> }) {
  const context = await requirePage('case.synthesis', 'case.ai.summary', async () => {
    const { caseId } = await params;
    return UUID.test(caseId) ? caseResource(caseId, clock.now()) : null;
  });
  const t = translator(context.locale);
  const resource = context.resource;
  if (resource?.kind !== 'case') return null;
  const view = await caseView(resource.snapshot.caseFileId, context.subject, resource.snapshot);
  if (!view) return null;
  const authContext = { mode: context.mode, demoToolsEnabled: context.demoToolsEnabled, now: clock.now() };
  const synthesis = await synthesisView(context.subject, resource.snapshot, authContext);
  const caseId = view.header.id;
  const messages = dictionary(context.locale, ['errors.']);
  const rule = ACTIONS['case.ai.summary'];

  const labels: ProposalLabels = {
    sections: Object.fromEntries(SUMMARY_SECTIONS.map((s) => [s, t(`synthesis.section.${s}`)])) as ProposalLabels['sections'],
    paragraph: t('synthesis.paragraph'),
    suggestion: t('ai.suggestionLabel'),
    synthesis: t('ai.synthesisLabel'),
    unshowable: t('synthesis.unshowable'),
    changed: t('synthesis.changed'),
    accept: t('synthesis.accept'),
    edit: t('synthesis.edit'),
    reject: t('synthesis.reject'),
    saveEdit: t('synthesis.saveEdit'),
    cancelEdit: t('synthesis.cancelEdit'),
    remove: t('synthesis.remove'),
    entryLabel: t('synthesis.entryLabel'),
  };
  const rejectLines = {
    title: t('synthesis.rejectLines.title'),
    effectLabel: t('actions.confirm.effect'),
    effect: t('synthesis.rejectLines.effect'),
    notifiedLabel: t('actions.confirm.notified'),
    notified: t('synthesis.rejectLines.notified'),
    basisLabel: t('actions.confirm.legalBasis'),
    basis: legalBasisText(t, resolveLegalBasis(rule)),
    confirm: t('common.confirm'),
    cancel: t('common.cancel'),
  };
  const blocked = synthesis.inDeliberation ? t('synthesis.deliberation') : synthesis.active ? null : `${t('ai.functionDisabled')}. ${t('synthesis.manual')}`;
  const [latest, ...older] = synthesis.proposals.map((p) => ({ proposal: cardOf(t, p, synthesis.sources), when: dateTime(t, p.createdAt) }));
  const card = (proposal: ProposalCardView) => <ProposalCard caseId={caseId} proposal={proposal} labels={labels} rejectLines={rejectLines} messages={messages} />;

  return (
    <Frame context={context}>
      <PageHeader title={t('screens.cases-:caseId-synthesis')}>
        <p className="mt-3">
          <a href={`/cases/${caseId}`}>
            {t('synthesis.back')} <CaseNumber value={view.header.number} labelTemplate={t('common.caseNumberLabel')} />
          </a>
        </p>
      </PageHeader>
      <p className="mb-2 max-w-3xl text-text-muted">{t('synthesis.intro')}</p>
      <p className="mb-6 max-w-3xl text-text-muted">{t('synthesis.model')}</p>
      <div className="card mb-8 max-w-3xl px-5 py-5">
        {synthesis.sources.length === 0 ? (
          <p>{t('synthesis.noDocuments')}</p>
        ) : (
          <SummaryRequestForm
            caseId={caseId}
            sources={synthesis.sources.map((s) => ({ kind: s.kind, id: s.id, label: sourceLabel(t, s), unavailable: s.paragraphs === 0 ? t('synthesis.noText') : null }))}
            max={SECURITY_POLICY.ai.maxSources}
            blocked={blocked}
            labels={{
              legend: t('synthesis.documents'),
              submit: t(rule.labelKey),
              waiting: t('synthesis.waiting'),
              tooMany: t('synthesis.tooMany', { max: SECURITY_POLICY.ai.maxSources }),
            }}
            messages={messages}
          />
        )}
      </div>
      <section aria-labelledby="synthesis-proposals">
        <h2 id="synthesis-proposals" className="mb-4 text-xl font-semibold">
          {t('synthesis.proposals')}
        </h2>
        {!latest ? <p>{t('synthesis.none')}</p> : null}
        {latest ? (
          <section key={latest.proposal.id} className="card mb-4 px-4 py-4 sm:px-5">
            <h3 className="mb-3 text-lg font-semibold">{t('synthesis.latest', { when: latest.when })}</h3>
            {card(latest.proposal)}
          </section>
        ) : null}
        {older.map(({ proposal, when }) => (
          <details key={proposal.id} className="card mb-3 px-4 py-3 sm:px-5">
            <summary className="flex min-h-11 cursor-pointer items-center font-semibold">{t('synthesis.older', { when })}</summary>
            <div className="mt-3">{card(proposal)}</div>
          </details>
        ))}
      </section>
    </Frame>
  );
}
