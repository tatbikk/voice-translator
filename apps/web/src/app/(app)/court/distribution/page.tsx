import { authorize, moroccoDay, resolveLegalBasis, ACTIONS } from '@mahkama/core';
import type { Metadata } from 'next';
import { dictionary } from '@/i18n/dictionary';
import { translator } from '@/i18n/translate';
import { Frame } from '@/components/shell/Frames';
import { legalBasisText } from '@/components/shell/legal-basis-text';
import { longDay } from '@/components/case/format';
import { DelegationBlock, type DelegationRow } from '@/components/court/DelegationBlock';
import { DeparturesTable } from '@/components/court/DeparturesTable';
import { RuleStatementView } from '@/components/court/RuleStatementView';
import { PageHeader } from '@/components/ui/PageHeader';
import { delegationsOf, departuresCount, departuresOf, eligibleDeputies, ruleStatement } from '@/server/assignment/court-screens';
import { subjectCourt } from '@/server/assignment/delegations';
import { clock } from '@/server/clock';
import { screenMetadata } from '@/server/page-metadata';
import { requirePage } from '@/server/permissions/guard';

export const generateMetadata = (): Promise<Metadata> => screenMetadata('screens.court-distribution');

// «قواعد التوزيع» (study, «شاشة قواعد التوزيع»; decision 113): the rule in force
// in the court in plain language, and the log of the cases where its proposal
// was departed from, each with its reason — the screen is itself a guarantee:
// the distribution follows a known rule, and a departure is lawful when it is
// reasoned and visible. For the court's president and the judge he delegated;
// the delegations, and how to grant or end one, for the president alone.
export default async function DistributionPage() {
  const context = await requirePage('distribution', 'court.distribution.view', (subject) => subjectCourt(subject));
  const t = translator(context.locale);
  const now = clock.now();
  const court = context.resource;
  if (court?.kind !== 'court') return null;
  const authContext = { mode: context.mode, demoToolsEnabled: context.demoToolsEnabled, now };
  const presides = authorize(context.subject, 'court.delegation.grant', court, authContext).allowed;
  const [rule, departures, departureTotal, delegations, deputies] = await Promise.all([
    ruleStatement(court.courtId, now),
    departuresOf(court.courtId),
    departuresCount(court.courtId),
    presides ? delegationsOf(court.courtId, now) : Promise.resolve([]),
    presides ? eligibleDeputies(court.courtId, context.subject.userId) : Promise.resolve([]),
  ]);
  const rows: DelegationRow[] = delegations.map((d) => ({
    id: d.id,
    deputyUserId: d.deputyUserId,
    deputyName: d.deputyName,
    period: t('distribution.delegations.period', { from: longDay(moroccoDay(d.startsAt)), to: longDay(moroccoDay(new Date(d.endsAt.getTime() - 1))) }),
    state: d.inForce ? 'IN_FORCE' : d.endable ? 'UPCOMING' : 'ENDED',
    inForce: d.inForce,
    endable: d.endable,
  }));
  const linesOf = (code: 'court.delegation.grant' | 'court.delegation.end') => ({
    effectLabel: t('actions.confirm.effect'),
    effect: t(`actions.${code}.effect`),
    notifiedLabel: t('actions.confirm.notified'),
    notified: t(`actions.${code}.notified`),
    basisLabel: t('actions.confirm.legalBasis'),
    basis: legalBasisText(t, resolveLegalBasis(ACTIONS[code], court)),
  });
  const dict = dictionary(context.locale, ['errors.', 'common.', 'filing.choose', 'case.act.', 'distribution.', 'actions.court.']);
  return (
    <Frame context={context}>
      <PageHeader title={t('screens.court-distribution')}>
        <p className="mt-2 max-w-3xl text-text-muted">{t('distribution.intro')}</p>
      </PageHeader>
      <section aria-labelledby="rule-title" className="card px-5 py-5">
        <h2 id="rule-title" className="mb-3 text-2xl">{t('distribution.rule')}</h2>
        <RuleStatementView rule={rule} t={t} />
      </section>
      <section aria-labelledby="departures-title" className="mt-10">
        <h2 id="departures-title" className="mb-2 text-2xl">{t('distribution.departures')}</h2>
        <p className="mb-4 max-w-3xl text-text-muted">{t('distribution.departures.intro')}</p>
        <DeparturesTable departures={departures} t={t} numberLabel={t('common.caseNumberLabel')} />
        {departureTotal > departures.length ? (
          <p className="mt-3 text-sm text-text-muted">{t('distribution.departures.cut', { shown: departures.length, total: departureTotal })}</p>
        ) : null}
      </section>
      {presides ? (
        <section aria-labelledby="delegations-title" className="mt-10">
          <h2 id="delegations-title" className="mb-2 text-2xl">{t('distribution.delegations')}</h2>
          <p className="mb-4 max-w-3xl text-text-muted">{t('distribution.delegations.intro')}</p>
          <DelegationBlock
            delegations={rows}
            deputies={deputies}
            dict={dict}
            today={moroccoDay(now)}
            grantLines={linesOf('court.delegation.grant')}
            endLines={linesOf('court.delegation.end')}
          />
        </section>
      ) : null}
    </Frame>
  );
}
