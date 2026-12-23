import { formatMoroccoDate, formatMoroccoTime, roleLabelKey } from '@mahkama/core';
import type { Dict } from '@/components/client/messages';
import type { Translator } from '@/i18n/translate';
import type { MinutesRecord, MinutesSignature, MinutesView } from '@/server/hearings/minutes';
import { dateTime, dirhams } from './format';
import { MinutesCorrectButton, MinutesEditor, MinutesReturnButton, MinutesSignButton, type MinutesActView } from './MinutesActs';

// «محضر الجلسة» on the case page (Phase 5, lot 5ج; art. 91): the file's minutes, hearing after hearing, each to whoever the server
// gave it. What was written is plain text, never markup.

export const MINUTES_ACT_CODES = ['case.minutes.record', 'case.minutes.sign', 'case.minutes.return', 'case.minutes.correct'] as const;
type MinutesAct = (typeof MINUTES_ACT_CODES)[number];

const SECTION = 'documents.minutes.section';

interface Shared {
  readonly t: Translator;
  readonly dict: Dict;
  readonly caseFileId: string;
  /** the acts the core listed for this reader */
  readonly acts: Partial<Record<MinutesAct, MinutesActView>>;
}

export function MinutesSection({ views, elsewhere, ...shared }: Shared & { views: readonly MinutesView[]; /** the number of the file, on the page of its hearing: it went to another panel since */ elsewhere?: string }) {
  if (views.length === 0) return null;
  const { t } = shared;
  const id = elsewhere === undefined ? 'hearing-minutes' : `hearing-minutes-${shared.caseFileId}`;
  return (
    <section id={id} aria-labelledby={`${id}-title`} data-testid="hearing-minutes" className="card mb-8 px-5 py-5">
      <h2 id={`${id}-title`} className="text-xl">{elsewhere === undefined ? t('hearingMinutes.title') : t('hearingMinutes.elsewhere.title', { number: elsewhere })}</h2>
      <p className="mt-2 text-sm text-text-muted">{t(elsewhere === undefined ? 'hearingMinutes.intro' : 'hearingMinutes.elsewhere.intro')}</p>
      {views.map((view) => (
        <MinutesOfHearing key={view.listingId} view={view} {...shared} />
      ))}
    </section>
  );
}

function MinutesOfHearing({ view, t, dict, caseFileId, acts }: Shared & { view: MinutesView }) {
  const sign = acts['case.minutes.sign'];
  const giveBack = acts['case.minutes.return'];
  const correct = acts['case.minutes.correct'];
  const common = { caseFileId, dict };
  const annexBack = view.corrections.find((a) => a.stage === 'DRAFT');
  const waits = view.stage === 'SUBMITTED';
  return (
    <article data-stage={view.stage} className="mt-4 border-t border-line pt-3 break-words">
      <h3 className="text-base font-semibold">{t('hearingMinutes.of', { date: dateTime(t, view.hearingAt), room: view.room })}</h3>
      <p className="mt-1" data-testid="minutes-stage">
        <span className="text-sm text-text-muted">{t('hearingMinutes.stageLabel')}: </span>
        {t(`hearingMinutes.stage.${view.stage}`)}
      </p>
      {view.returned ? <Returned t={t} returned={view.returned} /> : null}
      {view.form ? (
        <MinutesEditor
          {...common}
          listingId={view.listingId}
          minutesId={view.minutesId}
          version={view.form.version}
          proceedings={view.form.proceedings}
          submissions={view.form.submissions}
          declarations={view.form.declarations}
          parties={view.form.parties}
          decided={view.decided}
          signAct={sign ?? null}
          maySign={view.may.sign && view.stage === 'DRAFT'}
          preview={view.preview && { sha256: view.preview.sha256, text: <Record t={t} record={view.preview.record} /> }}
        />
      ) : view.record ? (
        <Record t={t} record={view.record} />
      ) : view.stage === 'SUBMITTED' || view.stage === 'SIGNED' ? (
        <p className="mt-2 rounded border border-s-4 border-s-elapsed px-4 py-3">{t('hearingMinutes.mismatch')}</p>
      ) : null}
      <Signatures t={t} signatures={view.signatures} />
      {view.copyDocumentId ? (
        <p className="mt-2">
          <a href={`/api/v1/cases/${caseFileId}/documents/${view.copyDocumentId}/file`}>{t('hearingMinutes.copy')}</a>
        </p>
      ) : null}
      {waits && view.minutesId && view.sha256 && (view.may.sign || view.may.giveBack) ? (
        <div className="mt-3 flex flex-wrap gap-3">
          {view.may.sign && sign ? <MinutesSignButton {...common} act={sign} minutesId={view.minutesId} signs={{ sha256: view.sha256 }} /> : null}
          {view.may.giveBack && giveBack ? <MinutesReturnButton {...common} act={giveBack} minutesId={view.minutesId} sha256={view.sha256} /> : null}
        </div>
      ) : null}
      {view.corrections.map((annex) => (
        <div key={annex.minutesId} data-annex={annex.number} className="mt-3 rounded border border-line px-4 py-3">
          <h4 className="text-base font-semibold">{t('hearingMinutes.annex.title', { number: annex.number })}</h4>
          <p className="mt-1">
            <span className="text-sm text-text-muted">{t('hearingMinutes.stageLabel')}: </span>
            {t(`hearingMinutes.stage.${annex.stage}`)}
          </p>
          {annex.returned ? <Returned t={t} returned={annex.returned} /> : null}
          <p className="mt-2 whitespace-pre-line">{annex.text}</p>
          <Signatures t={t} signatures={annex.signatures} />
          {annex.copyDocumentId ? (
            <p className="mt-2">
              <a href={`/api/v1/cases/${caseFileId}/documents/${annex.copyDocumentId}/file`}>{t('hearingMinutes.annex.copy', { number: annex.number })}</a>
            </p>
          ) : null}
          {annex.stage === 'SUBMITTED' && annex.sha256 && (view.may.sign || view.may.giveBack) ? (
            <div className="mt-3 flex flex-wrap gap-3">
              {view.may.sign && sign ? <MinutesSignButton {...common} act={sign} minutesId={annex.minutesId} signs={{ sha256: annex.sha256 }} /> : null}
              {view.may.giveBack && giveBack ? <MinutesReturnButton {...common} act={giveBack} minutesId={annex.minutesId} sha256={annex.sha256} /> : null}
            </div>
          ) : null}
        </div>
      ))}
      {view.may.correct && correct && view.minutesId ? (
        <div className="mt-3">
          <MinutesCorrectButton {...common} act={correct} minutesId={view.minutesId} initialText={annexBack?.text ?? ''} />
        </div>
      ) : null}
    </article>
  );
}

function Returned({ t, returned }: { t: Translator; returned: { readonly reason: string; readonly at: Date } }) {
  return (
    <div data-testid="minutes-returned" className="mt-2 rounded border border-s-4 border-s-approaching bg-approaching-bg px-4 py-3">
      <p className="font-semibold">{t('hearingMinutes.returned', { date: formatMoroccoDate(returned.at) })}</p>
      <p className="mt-1 whitespace-pre-line">{returned.reason}</p>
    </div>
  );
}

function Signatures({ t, signatures }: { t: Translator; signatures: readonly MinutesSignature[] }) {
  if (signatures.length === 0) return null;
  return (
    <div className="mt-3" data-testid="minutes-signatures">
      <p className="text-sm text-text-muted">{t('hearingMinutes.signatures')}</p>
      <ul>
        {signatures.map((s) => (
          <li key={s.role}>{t('hearingMinutes.signature', { name: s.name, role: t(roleLabelKey(s.role)), date: dateTime(t, s.at) })}</li>
        ))}
      </ul>
    </div>
  );
}

/** The four sections of the text as signed, in the words the printed copy uses. */
function Record({ t, record }: { t: Translator; record: MinutesRecord }) {
  const at = (iso: string) => ({ date: formatMoroccoDate(new Date(iso)), time: formatMoroccoTime(new Date(iso)) });
  const list = (names: readonly string[]) => names.join(t('documents.orderCopy.separator'));
  const title = 'mt-4 text-base font-semibold';
  const { decision } = record;
  return (
    <div data-testid="minutes-record">
      <p className="mt-2">
        {t('documents.minutes.intro', { ...at(record.hearingStartsAt), room: record.room, panel: record.panel, mode: t(`documents.minutes.mode.${record.mode}`), president: record.composition.president, clerk: record.composition.clerk })}
        {record.composition.members.length > 0 ? ` ${t('documents.minutes.members', { names: list(record.composition.members) })}` : ''}
      </p>
      <h4 className={title}>{t(`${SECTION}.attendance`)}</h4>
      <ul>
        {record.attendance.map((a, i) => (
          <li key={i}>
            {t(a.counsel ? 'documents.minutes.presenceCounsel' : 'documents.minutes.presence', { name: a.name, side: t(`case.parties.side.${a.side}`), state: t(`attendance.state.${a.state}`), ...(a.counsel ? { counsel: a.counsel } : {}) })}
            {a.shortNotice ? ` ${t('documents.minutes.shortNotice')}` : ''}
          </li>
        ))}
        {record.prosecution ? <li>{t(`attendance.prosecution.${record.prosecution}`)}</li> : null}
      </ul>
      <h4 className={title}>{t(`${SECTION}.proceedings`)}</h4>
      <p className="whitespace-pre-line">{record.proceedings}</p>
      <h4 className={title}>{t(`${SECTION}.submissions`)}</h4>
      {record.briefs.map((b, i) => (
        <p key={i}>{t('documents.minutes.brief', { kind: t(`briefs.kind.${b.kind}`), party: b.party, date: at(b.filedAt).date })}</p>
      ))}
      {record.submissions ? <p className="whitespace-pre-line">{record.submissions}</p> : null}
      {record.declarations.map((d, i) => {
        const [party = ''] = d.parties;
        const claim = d.claim
          ? t(d.claim.amountCents === null ? 'documents.minutes.claimNoAmount' : 'documents.minutes.claim', {
              category: t(`case.claims.category.${d.claim.category}`),
              nature: t(`case.claims.nature.${d.claim.nature}`),
              ...(d.claim.amountCents === null ? {} : { amount: dirhams(t, BigInt(d.claim.amountCents)) }),
            })
          : '';
        return (
          <div key={i} className="mt-2">
            <p>
              {d.kind === 'CONCILIATION'
                ? t('documents.minutes.declared.CONCILIATION', { names: list(d.parties) })
                : d.kind === 'CLAIM_WITHDRAWN'
                  ? t('documents.minutes.declared.CLAIM_WITHDRAWN', { party, claim })
                  : t(`documents.minutes.declared.ACTION_WITHDRAWN.${d.origin ?? 'ORIGINAL'}`, { party })}
            </p>
            {d.text ? <p className="whitespace-pre-line">{d.text}</p> : null}
            {d.represented.map((r) => (
              <p key={r.party}>{t(r.specialPower ? 'documents.minutes.specialPower' : 'documents.minutes.noSpecialPower', { party: r.party })}</p>
            ))}
          </div>
        );
      })}
      {record.briefs.length === 0 && record.submissions === '' && record.declarations.length === 0 ? <p>{t('documents.minutes.nothingSubmitted')}</p> : null}
      <h4 className={title}>{t(`${SECTION}.decision`)}</h4>
      <p>{t(`hearingResults.outcome.${decision.kind}`)}</p>
      {decision.reasonCode ? <p>{t('documents.minutes.reason', { reason: t(`hearingResults.reason.${decision.reasonCode}`) })}</p> : null}
      {decision.reason ? <p className="whitespace-pre-line">{decision.reason}</p> : null}
      {decision.nextAt ? <p>{t(decision.kind === 'RESERVED' ? 'documents.minutes.pronouncement' : 'documents.minutes.next', { ...at(decision.nextAt), room: decision.nextRoom ?? '' })}</p> : null}
    </div>
  );
}
