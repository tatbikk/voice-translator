import { ACTIONS, resolveLegalBasis, roleLabelKey } from '@mahkama/core';
import type { Dict } from '@/components/client/messages';
import { dateTime } from '@/components/case/format';
import { legalBasisText } from '@/components/shell/legal-basis-text';
import { TABLE } from '@/components/ui/table-style';
import { TableFrame } from '@/components/ui/TableFrame';
import type { Translator } from '@/i18n/translate';
import type { RegisterView } from '@/server/hearings/register';
import { RegisterSignButton } from './HearingActs';

// «سجل الجلسة» on the page of the hearing (Phase 5, lot 5ج; arts. 91 and 112): made by rules from the decisions and the minutes,
// never written by hand; the server says whether its two signatures still verify.

const HASH_SHOWN = 12;

export function HearingRegisterCard({
  t,
  dict,
  hearingId,
  raised,
  pending,
  register,
  preview,
  signs,
}: {
  t: Translator;
  dict: Dict;
  hearingId: string;
  raised: boolean;
  /** the files decided on whose minutes are not signed by both */
  pending: number;
  register: RegisterView | null;
  /** what its clerk is about to sign */
  preview: Pick<RegisterView, 'sha256' | 'entries'> | null;
  /** the reader signs it now */
  signs: boolean;
}) {
  const rule = ACTIONS['hearing.register.sign'];
  const shown = register ?? preview;
  return (
    <section aria-labelledby="hearing-register-title" data-testid="hearing-register" className="card mt-8 px-5 py-5 break-words">
      <h2 id="hearing-register-title" className="text-xl">{t('hearingRegister.title')}</h2>
      {!raised ? (
        <p className="mt-2">{t('hearingRegister.beforeRaise')}</p>
      ) : pending > 0 ? (
        <p className="mt-2">{t('hearingRegister.pending', { count: pending })}</p>
      ) : register ? (
        <>
          <RegisterTable t={t} entries={register.entries} />
          <RegisterSignatures t={t} signatures={register.signatures} />
        </>
      ) : (
        <>
          <p className="mt-2">{t('hearingRegister.ready')}</p>
          {signs && preview ? <RegisterTable t={t} entries={preview.entries} /> : null}
        </>
      )}
      {signs && shown ? (
        <div className="mt-4">
          <RegisterSignButton
            hearingId={hearingId}
            sha256={shown.sha256}
            label={t('actions.hearing.register.sign.label')}
            dict={dict}
            lines={{
              effectLabel: t('actions.confirm.effect'),
              effect: t(rule.effectKey),
              notifiedLabel: t('actions.confirm.notified'),
              notified: t(rule.notifiedKey),
              basisLabel: t('actions.confirm.legalBasis'),
              basis: legalBasisText(t, resolveLegalBasis(rule, undefined)),
            }}
          />
        </div>
      ) : null}
    </section>
  );
}

function RegisterTable({ t, entries }: { t: Translator; entries: RegisterView['entries'] }) {
  const columns = ['number', 'parties', 'outcome', 'reason', 'next', 'hash'] as const;
  return (
    <div className="mt-3">
      <TableFrame label={t('hearingRegister.title')}>
        <table className={TABLE.table}>
          <caption className="sr-only">{t('hearingRegister.title')}</caption>
          <thead>
            <tr className={TABLE.headRow}>
              {columns.map((c) => (
                <th key={c} scope="col" className={TABLE.th}>{t(`hearingRegister.${c}`)}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {entries.map((e) => (
              <tr key={e.caseFileId} className={TABLE.row} data-register-case={e.number}>
                <th scope="row" className={TABLE.rowHeader}>
                  <a href={`/cases/${e.caseFileId}`}>
                    <bdi dir="ltr" className="ltr-run tabular-nums">{e.number}</bdi>
                  </a>
                </th>
                <td className={TABLE.td}>
                  <ul>
                    {e.parties.map((p, i) => (
                      <li key={i}>{t('hearingRegister.party', { name: p.name, side: t(`case.parties.side.${p.side}`), state: t(`attendance.state.${p.state}`) })}</li>
                    ))}
                  </ul>
                </td>
                <td className={TABLE.td}>{t(`hearingResults.outcome.${e.outcome}`)}</td>
                <td className={TABLE.td}>{e.reasonCode ? t(`hearingResults.reason.${e.reasonCode}`) : t('hearingRegister.none')}</td>
                <td className={TABLE.td}>{e.nextAt ? dateTime(t, new Date(e.nextAt)) : t('hearingRegister.none')}</td>
                <td className={TABLE.td}>
                  <details>
                    <summary className="min-h-11 cursor-pointer">
                      <bdi dir="ltr" className="ltr-run">{e.minutesSha256.slice(0, HASH_SHOWN)}…</bdi>
                    </summary>
                    <bdi dir="ltr" className="ltr-run block break-all text-sm">{e.minutesSha256}</bdi>
                  </details>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableFrame>
    </div>
  );
}

function RegisterSignatures({ t, signatures }: { t: Translator; signatures: RegisterView['signatures'] }) {
  return (
    <>
      <h3 className="mt-4 text-base font-semibold">{t('hearingRegister.signatures')}</h3>
      <ul data-testid="register-signatures" className="mt-1">
        {signatures.map((s) => (
          <li key={s.role}>
            {t('hearingMinutes.signature', { name: s.name, role: t(roleLabelKey(s.role)), date: dateTime(t, s.at) })}
            {' — '}
            <span className={s.valid ? undefined : 'font-semibold text-elapsed'}>{t(s.valid ? 'hearingRegister.valid' : 'hearingRegister.invalid')}</span>
            {s.simulated ? ` (${t('case.documents.simulatedStamp')})` : ''}
          </li>
        ))}
      </ul>
    </>
  );
}
