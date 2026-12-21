import type { ReactNode } from 'react';
import { ACTIONS, resolveLegalBasis, BAILIFF_DECLINE_REASONS, SECURITY_POLICY } from '@mahkama/core';
import type { Translator } from '@/i18n/translate';
import type { Dict } from '@/components/client/messages';
import { dateTime, longDay } from '@/components/case/format';
import { legalBasisText } from '@/components/shell/legal-basis-text';
import { EmptyState } from '@/components/ui/EmptyState';
import { Notice } from '@/components/ui/Notice';
import { ProvisionalMark } from '@/components/ui/ProvisionalMark';
import type { BoxEnvelope } from '@/server/envelopes/box';
import { BailiffCertificate } from './BailiffCertificate';
import { EnvelopeAct } from './EnvelopeAct';

// «صندوق الطيات المسندة» (conception, «واجهة المفوض القضائي»; Phase 3, lot 6أ, decision 140): a card per envelope of
// the bailiff, the nearest last day of service first. Phone first: one column, the acts as large buttons. Everything
// shown was read for him alone; the acts are those the core grants on the envelope.

/** The act of the certificate of delivery (lot 6ب-2, decision 142): one button, one form, its scan filed. */
const CERTIFICATE_ACT = 'envelope.certificate.file';

/** The last day of service is flagged when it is three days away or less, or has passed. */
const ALERT_DAYS = 3;

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-0.5 sm:grid-cols-[9rem_1fr] sm:gap-4">
      <dt className="font-semibold text-ink-800">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function daysText(t: Translator, days: number): string {
  if (days < 0) return t('bailiff.lastDayPassed', { days: -days });
  if (days === 0) return t('bailiff.lastDayToday');
  return days === 1 ? t('bailiff.daysLeftOne') : t('bailiff.daysLeft', { days });
}

function actLines(t: Translator, code: string) {
  const rule = ACTIONS[code];
  if (!rule) throw new Error(`no rule for ${code}`);
  return {
    title: t(rule.labelKey),
    effectLabel: t('actions.confirm.effect'),
    effect: t(rule.effectKey),
    notifiedLabel: t('actions.confirm.notified'),
    notified: t(rule.notifiedKey),
    basisLabel: t('actions.confirm.legalBasis'),
    basis: legalBasisText(t, resolveLegalBasis(rule)),
    confirm: t('common.confirm'),
    cancel: t('common.cancel'),
  };
}

export function BailiffBox({ envelopes, attachments = {}, now, t, dict }: { envelopes: readonly BoxEnvelope[]; /** the documents of each envelope of a brief (F4-08), by envelope */ attachments?: Readonly<Record<string, readonly { id: string; sha256: string; title: string | null }[]>>; /** the instant of the page, by the platform's clock */ now: string; t: Translator; dict: Dict }) {
  const reasons = BAILIFF_DECLINE_REASONS.map((value) => ({ value, label: t(`bailiff.declineReason.${value}`) }));
  return (
    <section aria-labelledby="box-title">
      <h2 id="box-title" className="sr-only">
        {t('bailiff.list')}
      </h2>
      {envelopes.length === 0 ? <EmptyState text={t('bailiff.empty')} /> : null}
      <ul className="space-y-6">
        {envelopes.map((e) => {
          const alert = e.daysLeft !== null && e.daysLeft <= ALERT_DAYS;
          const state = e.status === 'IN_PROGRESS' ? 'IN_PROGRESS' : e.accepted ? 'ACCEPTED' : 'DISPATCHED';
          return (
            <li key={e.id} aria-labelledby={`env-${e.id}`} data-envelope={e.id} className="card px-4 py-5 sm:px-5">
              <h3 id={`env-${e.id}`} className="text-xl">
                {t(`bailiff.kind.${e.purpose}`)} — {e.party.name}
              </h3>
              <p className="mt-1 text-sm text-text-muted">{t(`bailiff.status.${state}`)}</p>
              {e.personal ? (
                <p className="mt-3 font-semibold" data-personal>{t('bailiff.personal')}</p>
              ) : null}
              {e.superseded ? (
                <div className="mt-4" data-superseded>
                  <Notice tone="warning">
                    <p className="font-semibold">{t('bailiff.superseded.title')}</p>
                    <p className="mt-1 text-sm">{t('bailiff.superseded.body')}</p>
                  </Notice>
                </div>
              ) : null}
              {e.localAuthority ? (
                <div className="mt-4" data-local-authority>
                  <Notice tone="warning">
                    <p className="font-semibold">{t('bailiff.localAuthority.title')}</p>
                    <p className="mt-1 text-sm">{t('bailiff.localAuthority.body')}</p>
                  </Notice>
                </div>
              ) : null}
              <dl className="mt-4 space-y-2">
                <Fact label={t('bailiff.file')}>
                  <bdi className="ltr-run" dir="ltr">{e.fileNumber}</bdi>
                </Fact>
                <Fact label={t('bailiff.court')}>{e.court}</Fact>
                <Fact label={t('bailiff.party')}>{e.party.name}</Fact>
                <Fact label={t('bailiff.capacity')}>
                  {t('bailiff.capacityOf', { side: t(`case.parties.side.${e.party.side}`), kind: t(`case.parties.kind.${e.party.personKind}`) })}
                </Fact>
                <Fact label={t('bailiff.addresses')}>
                  {e.addresses.length === 0 ? (
                    t('bailiff.noAddress')
                  ) : (
                    <ul className="space-y-1">
                      {e.addresses.map((a) => (
                        <li key={`${a.kind}-${a.value}`}>
                          {t(`case.parties.address.${a.kind}`)}: {a.value}
                        </li>
                      ))}
                    </ul>
                  )}
                </Fact>
                <Fact label={t('bailiff.hearing')}>{e.hearingStartsAt ? dateTime(t, e.hearingStartsAt) : t('bailiff.noHearing')}</Fact>
                <Fact label={t('bailiff.lastDay')}>
                  {e.lastServiceDay ? (
                    <>
                      <strong>{longDay(e.lastServiceDay)}</strong>
                      {e.lastServiceDayUncertain ? <ProvisionalMark text={t('common.provisionalValue')} /> : null}
                      {e.daysLeft !== null ? (
                        <span className={alert ? 'ms-2 font-semibold text-elapsed' : 'ms-2 text-text-muted'} data-days-left={e.daysLeft}>
                          {daysText(t, e.daysLeft)}
                        </span>
                      ) : null}
                      {alert ? (
                        <p role="alert" className="mt-1 font-semibold text-elapsed">
                          {t('bailiff.alert')}
                        </p>
                      ) : null}
                      <p className="mt-1 text-sm text-text-muted">{t('bailiff.lastDayHint')}</p>
                    </>
                  ) : (
                    t('bailiff.lastDayNone')
                  )}
                </Fact>
                {e.purpose === 'BRIEF' ? (
                  <Fact label={t('bailiff.attachments')}>
                    {(attachments[e.id] ?? []).length === 0 ? (
                      t('bailiff.attachmentsNone')
                    ) : (
                      <>
                      <p className="mb-1 text-sm text-text-muted">{t('bailiff.attachmentsHint')}</p>
                      <ul className="space-y-1" data-testid="envelope-attachments">
                        {(attachments[e.id] ?? []).map((d) => (
                          <li key={d.id}>
                            <a href={`/api/v1/envelopes/${e.id}/attachments/${d.id}`}>{t('bailiff.attachment.download', { title: d.title ?? t('bailiff.attachment.untitled') })}</a>
                            <span className="ms-2 text-sm text-text-muted">
                              {t('bailiff.attachment.hash')}: <bdi className="ltr-run" dir="ltr">{d.sha256.slice(0, 16)}</bdi>
                            </span>
                          </li>
                        ))}
                      </ul>
                      </>
                    )}
                  </Fact>
                ) : null}
                <Fact label={t('bailiff.copy')}>
                  {e.copyAvailable ? (
                    <a href={`/api/v1/envelopes/${e.id}/document`}>{t('bailiff.copy')}</a>
                  ) : (
                    t('bailiff.copyMissing')
                  )}
                </Fact>
              </dl>
              <div className="mt-5">
                <h4 className="sr-only">{t('bailiff.actions')}</h4>
                {e.actions.length === 0 ? (
                  <p className="text-sm text-text-muted">{t('bailiff.noActions')}</p>
                ) : (
                  <div className="flex flex-wrap gap-3">
                    {e.actions.includes(CERTIFICATE_ACT) ? (
                      <BailiffCertificate
                        envelopeId={e.id}
                        localAuthority={e.localAuthority}
                        now={now}
                        maxMb={SECURITY_POLICY.uploads.conclusionsMaxBytes / (1024 * 1024)}
                        lines={actLines(t, CERTIFICATE_ACT)}
                        dict={dict}
                      />
                    ) : null}
                    {e.actions
                      .filter((code) => code !== CERTIFICATE_ACT)
                      .map((code) => {
                      const lines = actLines(t, code);
                      return (
                        <EnvelopeAct
                          key={code}
                          envelopeId={e.id}
                          code={code}
                          label={lines.title}
                          lines={lines}
                          dict={dict}
                          {...(code === 'envelope.decline' ? { reasons } : {})}
                        />
                      );
                    })}
                  </div>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
