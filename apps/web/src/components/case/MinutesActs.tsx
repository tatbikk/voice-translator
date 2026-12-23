'use client';

import {
  declarationProblem,
  DECLARATIONS_MAX,
  MINUTES_NOTE_MAX,
  MINUTES_TEXT_MAX,
  SECURITY_POLICY,
  type ActionOrigin,
  type AttendanceEntry,
  type AttendanceState,
  type DeclarationKind,
  type MinutesDeclaration,
  type PartySide,
} from '@mahkama/core';
import { useRouter } from 'next/navigation';
import { useRef, useState, type ReactNode } from 'react';
import { apiPost, navigate } from '@/components/client/api';
import { errorText, money, tr, type Dict } from '@/components/client/messages';
import { clearRequestKey, requestKeyFor } from '@/components/client/request-key';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog, type ConfirmLines } from '@/components/ui/ConfirmDialog';

// The minutes of a file in a hearing (Phase 5, lot 5ج): the draft of its clerk, and the acts of the clerk and of the president,
// each shown only when the server offers it. The server checks everything again under the lock of the file.

const CONTROL = 'block w-full min-h-11 rounded border border-line-strong bg-paper px-3 py-2 text-base';

export interface MinutesActView {
  readonly label: string;
  readonly lines: Omit<ConfirmLines, 'confirm' | 'cancel' | 'title'>;
}

export interface EditorClaim {
  readonly claimId: string;
  readonly incidental: boolean;
  readonly category: string;
  readonly nature: string;
  /** centimes, in digits */
  readonly amountCents: string | null;
}

export interface EditorParty {
  readonly partyId: string;
  readonly name: string;
  readonly side: PartySide;
  readonly state: AttendanceState;
  readonly claims: readonly EditorClaim[];
}

interface Common {
  readonly caseFileId: string;
  readonly dict: Dict;
}

/** The window of one act on one text of minutes: its state, the request with its key, and the refusal read out. */
function useAct(caseFileId: string, code: string, scope: string, dict: Dict) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [secret, setSecret] = useState('');
  const requestKey = useRef('');
  const show = () => {
    setError(null);
    setSecret('');
    requestKey.current = requestKeyFor(scope, code);
    setOpen(true);
  };
  const send = async (body: Record<string, unknown>) => {
    setBusy(true);
    setError(null);
    const res = await apiPost(`/api/v1/cases/${caseFileId}/actions/${code}`, body, { 'Idempotency-Key': requestKey.current || requestKeyFor(scope, code) });
    setBusy(false);
    setSecret('');
    if (!res.ok) {
      setError(errorText(dict, res.error.messageKey));
      return;
    }
    clearRequestKey(scope, code);
    requestKey.current = '';
    setOpen(false);
    navigate(window.location.pathname);
  };
  return { open, setOpen, busy, error, setError, secret, setSecret, show, send };
}

function SecretField({ id, dict, value, onChange }: { id: string; dict: Dict; value: string; onChange: (value: string) => void }) {
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block font-medium">{tr(dict, 'case.act.secret')}</label>
      <p className="mb-2 text-sm text-text-muted">{tr(dict, 'case.act.secretHint.text')}</p>
      <input id={id} type="password" autoComplete="off" maxLength={SECURITY_POLICY.fields.passwordMax} className={CONTROL} value={value} onChange={(e) => { onChange(e.target.value); }} />
    </div>
  );
}

const lineProps = (act: MinutesActView, dict: Dict): ConfirmLines => ({ ...act.lines, title: act.label, confirm: tr(dict, 'common.confirm'), cancel: tr(dict, 'common.cancel') });

/** «توقيع المحضر»: the clerk signs the version he saved and the whole text shown to him, the president the hash of the text he read. */
export function MinutesSignButton({ caseFileId, dict, act, minutesId, signs }: Common & { act: MinutesActView; minutesId: string; signs: { readonly expectedVersion: number; readonly contentSha256: string } | { readonly sha256: string } }) {
  const dialog = useAct(caseFileId, 'case.minutes.sign', minutesId, dict);
  return (
    <>
      <Button variant="secondary" onClick={dialog.show}>{act.label}</Button>
      <ConfirmDialog open={dialog.open} onOpenChange={dialog.setOpen} busy={dialog.busy} error={dialog.error} onConfirm={() => void dialog.send({ minutesId, ...signs, secret: dialog.secret })} lines={lineProps(act, dict)}>
        <SecretField id={`minutes-sign-${minutesId}`} dict={dict} value={dialog.secret} onChange={dialog.setSecret} />
      </ConfirmDialog>
    </>
  );
}

/** «إعادة المحضر إلى كاتبه»: the remark of the president, which is required. */
export function MinutesReturnButton({ caseFileId, dict, act, minutesId, sha256 }: Common & { act: MinutesActView; minutesId: string; sha256: string }) {
  const dialog = useAct(caseFileId, 'case.minutes.return', minutesId, dict);
  const [reason, setReason] = useState('');
  const confirm = () => {
    if (reason.trim() === '') {
      dialog.setError(tr(dict, 'hearingMinutes.return.missing'));
      return;
    }
    void dialog.send({ minutesId, sha256, reason: reason.trim() });
  };
  return (
    <>
      <Button variant="secondary" onClick={() => { setReason(''); dialog.show(); }}>{act.label}</Button>
      <ConfirmDialog open={dialog.open} onOpenChange={dialog.setOpen} busy={dialog.busy} error={dialog.error} onConfirm={confirm} lines={lineProps(act, dict)}>
        <label htmlFor={`minutes-return-${minutesId}`} className="mb-1.5 block font-medium">{tr(dict, 'hearingMinutes.return.reason')}</label>
        <textarea id={`minutes-return-${minutesId}`} rows={4} maxLength={MINUTES_NOTE_MAX} className={CONTROL} value={reason} onChange={(e) => { setReason(e.target.value); }} />
      </ConfirmDialog>
    </>
  );
}

/** «تحرير ملحق تصحيح», starting from the text the president gave back, if one was. */
export function MinutesCorrectButton({ caseFileId, dict, act, minutesId, initialText }: Common & { act: MinutesActView; minutesId: string; initialText: string }) {
  const dialog = useAct(caseFileId, 'case.minutes.correct', minutesId, dict);
  const [text, setText] = useState(initialText);
  const confirm = () => {
    if (text.trim() === '') {
      dialog.setError(tr(dict, 'hearingMinutes.annex.missing'));
      return;
    }
    void dialog.send({ minutesId, text: text.trim(), secret: dialog.secret });
  };
  return (
    <>
      <Button variant="secondary" onClick={() => { setText(initialText); dialog.show(); }}>{act.label}</Button>
      <ConfirmDialog open={dialog.open} onOpenChange={dialog.setOpen} busy={dialog.busy} error={dialog.error} onConfirm={confirm} lines={lineProps(act, dict)}>
        <div className="space-y-4">
          <div>
            <label htmlFor={`minutes-annex-${minutesId}`} className="mb-1.5 block font-medium">{tr(dict, 'hearingMinutes.annex.field')}</label>
            <textarea id={`minutes-annex-${minutesId}`} rows={6} maxLength={MINUTES_NOTE_MAX} className={CONTROL} value={text} onChange={(e) => { setText(e.target.value); }} />
          </div>
          <SecretField id={`minutes-annex-secret-${minutesId}`} dict={dict} value={dialog.secret} onChange={dialog.setSecret} />
        </div>
      </ConfirmDialog>
    </>
  );
}

// ---------------------------------------------------------------------------
// The draft of the clerk.

interface Declared {
  readonly key: number;
  readonly kind: DeclarationKind;
  readonly partyIds: readonly string[];
  readonly origin: ActionOrigin | null;
  readonly claimId: string | null;
  readonly specialPowerPartyIds: readonly string[];
  readonly text: string;
}

const attended = (p: EditorParty) => p.state !== 'ABSENT';
const represented = (p: EditorParty) => p.state === 'BY_COUNSEL' || p.state === 'BY_AGENT';
const originsOf = (p: EditorParty): ActionOrigin[] => [
  ...(p.side === 'PLAINTIFF' || p.side === 'APPELLANT' ? (['ORIGINAL'] as const) : []),
  ...(p.claims.some((c) => c.incidental) ? (['INCIDENTAL'] as const) : []),
];
/** Who may state a declaration of this kind: the parties who attended and have what it is about. */
const eligible = (parties: readonly EditorParty[], kind: DeclarationKind) =>
  parties.filter(attended).filter((p) => (kind === 'ACTION_WITHDRAWN' ? originsOf(p).length > 0 : kind === 'CLAIM_WITHDRAWN' ? p.claims.length > 0 : true));

const bodyOf = (d: Declared): MinutesDeclaration => ({
  kind: d.kind,
  partyIds: d.partyIds,
  origin: d.origin,
  claimId: d.claimId,
  specialPowerPartyIds: d.specialPowerPartyIds.filter((id) => d.partyIds.includes(id)),
  text: d.text.trim() === '' ? null : d.text,
});
const snapshotOf = (proceedings: string, submissions: string, declarations: readonly Declared[]) => JSON.stringify([proceedings, submissions, declarations.map(bodyOf)]);

export function MinutesEditor({
  caseFileId,
  dict,
  listingId,
  minutesId,
  version,
  proceedings: initialProceedings,
  submissions: initialSubmissions,
  declarations: initialDeclarations,
  parties,
  decided,
  signAct,
  maySign,
  preview,
}: Common & {
  listingId: string;
  minutesId: string | null;
  version: number;
  proceedings: string;
  submissions: string;
  declarations: readonly MinutesDeclaration[];
  parties: readonly EditorParty[];
  decided: boolean;
  /** null while the server offers no signature */
  signAct: MinutesActView | null;
  maySign: boolean;
  /** the whole text he signs, as the server makes it of the version given */
  preview: { readonly sha256: string; readonly text: ReactNode } | null;
}) {
  const t = (key: string, params?: Readonly<Record<string, string | number>>) => tr(dict, key, params);
  const router = useRouter();
  const [start] = useState<readonly Declared[]>(() =>
    initialDeclarations.map((d, i) => ({ key: i, kind: d.kind, partyIds: d.partyIds, origin: d.origin, claimId: d.claimId, specialPowerPartyIds: d.specialPowerPartyIds, text: d.text ?? '' })),
  );
  const [proceedings, setProceedings] = useState(initialProceedings);
  const [submissions, setSubmissions] = useState(initialSubmissions);
  const [declarations, setDeclarations] = useState(start);
  const [saved, setSaved] = useState(() => ({ id: minutesId, version, content: snapshotOf(initialProceedings, initialSubmissions, start) }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const nextKey = useRef(initialDeclarations.length);
  const listHeading = useRef<HTMLHeadingElement>(null);
  const dirty = snapshotOf(proceedings, submissions, declarations) !== saved.content;
  const id = (name: string) => `minutes-${listingId}-${name}`;

  const touch = () => { setDone(false); };
  const change = (key: number, value: Partial<Declared>) => {
    touch();
    setDeclarations((all) => all.map((d) => (d.key === key ? { ...d, ...value } : d)));
  };
  const add = (kind: DeclarationKind) => {
    touch();
    const key = nextKey.current++;
    setDeclarations((all) => [...all, { key, kind, partyIds: [], origin: null, claimId: null, specialPowerPartyIds: [], text: '' }]);
  };
  const remove = (key: number) => {
    touch();
    setDeclarations((all) => all.filter((d) => d.key !== key));
    listHeading.current?.focus();
  };

  const save = async () => {
    setError(null);
    setDone(false);
    const file = { attendance: parties.map((p) => ({ partyId: p.partyId, state: p.state }) as AttendanceEntry), parties };
    for (const [index, d] of declarations.entries()) {
      const problem = declarationProblem(bodyOf(d), file);
      if (problem) {
        setError(t('hearingMinutes.problem.in', { number: index + 1, problem: t(`hearingMinutes.problem.${problem}`) }));
        return;
      }
    }
    const content = snapshotOf(proceedings, submissions, declarations);
    setBusy(true);
    const res = await apiPost<{ minutesId: string; version: number }>(`/api/v1/cases/${caseFileId}/minutes`, {
      listingId,
      expectedVersion: saved.version,
      proceedings,
      submissions,
      declarations: declarations.map(bodyOf),
    });
    setBusy(false);
    if (!res.ok) {
      setError(errorText(dict, res.error.messageKey));
      return;
    }
    setSaved({ id: res.data.minutesId, version: res.data.version, content });
    setDone(true);
    // The server then says what may be done with the draft as saved; what is typed stays.
    router.refresh();
  };

  const sectionTitle = 'mt-4 mb-1.5 block text-base font-semibold';
  const nameOf = (p: EditorParty) => t('exchange.party.label', { name: p.name, side: t(`case.parties.side.${p.side}`) });
  const claimLabel = (c: EditorClaim) =>
    t(c.amountCents === null ? 'documents.minutes.claimNoAmount' : 'documents.minutes.claim', {
      category: t(`case.claims.category.${c.category}`),
      nature: t(`case.claims.nature.${c.nature}`),
      ...(c.amountCents === null ? {} : { amount: money(dict, Number(c.amountCents)) }),
    });

  return (
    <div>
      <h4 className={sectionTitle}>{t('documents.minutes.section.attendance')}</h4>
      <p className="text-sm text-text-muted">{t('hearingMinutes.attendance.fromMarks')}</p>
      <ul className="mt-1">
        {parties.map((p) => (
          <li key={p.partyId}>{t('documents.minutes.presence', { name: p.name, side: t(`case.parties.side.${p.side}`), state: t(`attendance.state.${p.state}`) })}</li>
        ))}
      </ul>

      <h4 className={sectionTitle}>{t('documents.minutes.section.proceedings')}</h4>
      <label htmlFor={id('proceedings')} className="mb-1.5 block font-medium">{t('hearingMinutes.proceedings.field')}</label>
      <textarea id={id('proceedings')} rows={6} maxLength={MINUTES_TEXT_MAX} className={CONTROL} value={proceedings} onChange={(e) => { touch(); setProceedings(e.target.value); }} />

      <h4 className={sectionTitle}>{t('documents.minutes.section.submissions')}</h4>
      <label htmlFor={id('submissions')} className="mb-1.5 block font-medium">{t('hearingMinutes.submissions.field')}</label>
      <p id={id('submissions-hint')} className="mb-2 text-sm text-text-muted">{t('hearingMinutes.submissions.hint')}</p>
      <textarea id={id('submissions')} aria-describedby={id('submissions-hint')} rows={6} maxLength={MINUTES_TEXT_MAX} className={CONTROL} value={submissions} onChange={(e) => { touch(); setSubmissions(e.target.value); }} />

      <h5 ref={listHeading} tabIndex={-1} className="mt-4 font-semibold">{t('hearingMinutes.declarations.title')}</h5>
      <p className="text-sm text-text-muted">{t('hearingMinutes.declarations.intro')}</p>
      {declarations.length === 0 ? <p className="mt-1">{t('hearingMinutes.declarations.none')}</p> : null}
      {declarations.map((d, index) => {
        const field = (name: string) => id(`d${String(d.key)}-${name}`);
        const choices = eligible(parties, d.kind);
        const [partyId = ''] = d.partyIds;
        const party = parties.find((p) => p.partyId === partyId);
        const powers = parties.filter((p) => d.partyIds.includes(p.partyId) && represented(p));
        return (
          <fieldset key={d.key} data-declaration={d.kind} className="mt-3 space-y-3 rounded border border-line px-4 py-3">
            <legend className="px-1 font-medium">{t('hearingMinutes.declarations.item', { number: index + 1, kind: t(`hearingMinutes.declarations.kind.${d.kind}`) })}</legend>
            {d.kind === 'CONCILIATION' ? (
              <fieldset>
                <legend className="mb-1.5 block font-medium">{t('hearingMinutes.declarations.parties')}</legend>
                {choices.map((p) => (
                  <div key={p.partyId} className="flex min-h-11 items-center gap-2">
                    <input
                      id={field(p.partyId)}
                      type="checkbox"
                      className="h-5 w-5 shrink-0"
                      checked={d.partyIds.includes(p.partyId)}
                      onChange={(e) => { change(d.key, { partyIds: e.target.checked ? [...d.partyIds, p.partyId] : d.partyIds.filter((x) => x !== p.partyId) }); }}
                    />
                    <label htmlFor={field(p.partyId)}>{nameOf(p)}</label>
                  </div>
                ))}
              </fieldset>
            ) : (
              <div>
                <label htmlFor={field('party')} className="mb-1.5 block font-medium">{t('hearingMinutes.declarations.party')}</label>
                <select
                  id={field('party')}
                  className={CONTROL}
                  value={partyId}
                  onChange={(e) => {
                    const chosen = parties.find((p) => p.partyId === e.target.value);
                    const origins = chosen && d.kind === 'ACTION_WITHDRAWN' ? originsOf(chosen) : [];
                    change(d.key, { partyIds: chosen ? [chosen.partyId] : [], claimId: null, origin: origins.length === 1 ? (origins[0] ?? null) : null });
                  }}
                >
                  <option value="">{t('hearingMinutes.declarations.choose')}</option>
                  {choices.map((p) => (
                    <option key={p.partyId} value={p.partyId}>{nameOf(p)}</option>
                  ))}
                </select>
              </div>
            )}
            {d.kind === 'ACTION_WITHDRAWN' && party ? (
              <fieldset>
                <legend className="mb-1.5 block font-medium">{t('hearingMinutes.declarations.origin')}</legend>
                {originsOf(party).map((origin) => (
                  <div key={origin} className="flex min-h-11 items-center gap-2">
                    <input id={field(origin)} type="radio" name={field('origin')} className="h-5 w-5 shrink-0" checked={d.origin === origin} onChange={() => { change(d.key, { origin }); }} />
                    <label htmlFor={field(origin)}>{t(`hearingMinutes.declarations.originChoice.${origin}`)}</label>
                  </div>
                ))}
              </fieldset>
            ) : null}
            {d.kind === 'CLAIM_WITHDRAWN' && party ? (
              <div>
                <label htmlFor={field('claim')} className="mb-1.5 block font-medium">{t('hearingMinutes.declarations.claim')}</label>
                <select id={field('claim')} className={CONTROL} value={d.claimId ?? ''} onChange={(e) => { change(d.key, { claimId: e.target.value === '' ? null : e.target.value }); }}>
                  <option value="">{t('hearingMinutes.declarations.choose')}</option>
                  {party.claims.map((c) => (
                    <option key={c.claimId} value={c.claimId}>{claimLabel(c)}</option>
                  ))}
                </select>
              </div>
            ) : null}
            <div>
              <label htmlFor={field('text')} className="mb-1.5 block font-medium">{t(d.kind === 'CONCILIATION' ? 'hearingMinutes.declarations.agreed' : 'hearingMinutes.declarations.added')}</label>
              <textarea id={field('text')} rows={3} maxLength={MINUTES_NOTE_MAX} className={CONTROL} value={d.text} onChange={(e) => { change(d.key, { text: e.target.value }); }} />
            </div>
            {powers.map((p) => (
              <div key={p.partyId} className="flex min-h-11 items-center gap-2">
                <input
                  id={field(`power-${p.partyId}`)}
                  type="checkbox"
                  className="h-5 w-5 shrink-0"
                  checked={d.specialPowerPartyIds.includes(p.partyId)}
                  onChange={(e) => { change(d.key, { specialPowerPartyIds: e.target.checked ? [...d.specialPowerPartyIds, p.partyId] : d.specialPowerPartyIds.filter((x) => x !== p.partyId) }); }}
                />
                <label htmlFor={field(`power-${p.partyId}`)}>{t('hearingMinutes.declarations.specialPower', { party: p.name })}</label>
              </div>
            ))}
            <Button variant="quiet" onClick={() => { remove(d.key); }}>{t('hearingMinutes.declarations.remove', { number: index + 1 })}</Button>
          </fieldset>
        );
      })}
      {declarations.length < DECLARATIONS_MAX ? (
        <div className="mt-3 flex flex-wrap gap-3">
          {(['ACTION_WITHDRAWN', 'CLAIM_WITHDRAWN', 'CONCILIATION'] as const)
            .filter((kind) => eligible(parties, kind).length >= (kind === 'CONCILIATION' ? 2 : 1))
            .map((kind) => (
              <Button key={kind} variant="quiet" onClick={() => { add(kind); }}>{t(`hearingMinutes.declarations.add.${kind}`)}</Button>
            ))}
        </div>
      ) : null}

      <h4 className={sectionTitle}>{t('documents.minutes.section.decision')}</h4>
      <p>{t(decided ? 'hearingMinutes.decision.carried' : 'hearingMinutes.decision.awaited')}</p>

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <Button onClick={() => void save()} disabled={busy}>{t('hearingMinutes.draft.save')}</Button>
      </div>
      <p role="status" className="mt-2 text-sm">{done ? t('hearingMinutes.draft.saved') : ''}</p>
      <p role="alert" className="mt-1 text-sm text-elapsed">{error ?? ''}</p>
      <p className="text-sm text-text-muted">
        {!decided ? t('hearingMinutes.draft.signLater') : dirty ? t('hearingMinutes.draft.unsaved') : saved.id === null ? t('hearingMinutes.draft.saveFirst') : null}
      </p>
      {maySign && signAct && preview && saved.id && saved.version === version && !dirty && !busy ? (
        <div data-testid="minutes-preview" className="mt-4 rounded border border-line px-4 py-4">
          <h4 className="text-base font-semibold">{t('hearingMinutes.preview.title')}</h4>
          <p className="mt-1 text-sm text-text-muted">{t('hearingMinutes.preview.intro')}</p>
          {preview.text}
          <div className="mt-4">
            <MinutesSignButton caseFileId={caseFileId} dict={dict} act={signAct} minutesId={saved.id} signs={{ expectedVersion: saved.version, contentSha256: preview.sha256 }} />
          </div>
        </div>
      ) : null}
    </div>
  );
}
