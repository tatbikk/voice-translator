'use client';

import type { BriefClaim } from '@mahkama/core';
import { money, type Dict } from '@/components/client/messages';
import { Button } from '@/components/ui/Button';
import { FeeTable } from '@/components/filing/FeeTable';
import type { ClaimsFee } from '@/server/briefs/claims';

// «الطلبات» of a brief's draft (Phase 4, lot 4ط; arts. 26, 69, 173, 176 and 619): one row per claim, its nature from the case
// card's list, its amount in dirhams or none, its basis; saved as a whole, then the court fee the platform computed from them.
// The browser never computes a fee.

const CONTROL = 'block w-full min-h-11 rounded border border-line-strong bg-paper px-3 py-2 text-base text-text';
const CEILING_CENTS = 100_000_000_000_000;

export interface ClaimRow {
  readonly key: number;
  readonly nature: string;
  readonly amount: string;
  readonly noAmount: boolean;
  readonly description: string;
}

const blank = (key: number): ClaimRow => ({ key, nature: '', amount: '', noAmount: false, description: '' });
const isBlank = (row: ClaimRow): boolean => row.nature === '' && row.amount.trim() === '' && !row.noAmount && row.description.trim() === '';

/** «48.600» or «48600,50» in dirhams as whole centimes, by integers alone; null when unreadable or zero. */
export function centsOf(text: string): number | null {
  const [whole = '', fraction = '', ...rest] = text.replace(/\s/g, '').split(',');
  if (rest.length > 0 || !/^\d{0,2}$/.test(fraction) || (text.includes(',') && fraction === '')) return null;
  // A dot separates thousands, and only them.
  const groups = whole.split('.');
  if (!groups.every((g, i) => /^\d+$/.test(g) && (groups.length === 1 || (i === 0 ? g.length <= 3 : g.length === 3)))) return null;
  const cents = Number(groups.join('')) * 100 + Number(fraction.padEnd(2, '0'));
  return cents >= 1 && cents <= CEILING_CENTS ? cents : null;
}

const dirhamsOf = (cents: number): string => {
  const rest = cents % 100;
  return `${String((cents - rest) / 100)}${rest === 0 ? '' : `,${String(rest).padStart(2, '0')}`}`;
};

/** The rows of the claims saved; one blank row when the kind needs a claim and none is saved. */
export function rowsOf(claims: readonly BriefClaim[], required: boolean): readonly ClaimRow[] {
  if (claims.length === 0) return required ? [blank(0)] : [];
  return claims.map((c, i) => ({
    key: i,
    nature: c.nature,
    amount: c.amountCents === null ? '' : dirhamsOf(c.amountCents),
    noAmount: c.amountCents === null,
    description: c.description ?? '',
  }));
}

/** Whether what the rows state differs from what is saved (blank rows state nothing). */
export function claimsDirty(rows: readonly ClaimRow[], saved: readonly BriefClaim[]): boolean {
  const stated = rows.filter((r) => !isBlank(r)).map((r) => [r.nature, r.noAmount ? null : (centsOf(r.amount) ?? r.amount), r.description.trim()]);
  return JSON.stringify(stated) !== JSON.stringify(saved.map((c) => [c.nature, c.amountCents, c.description ?? '']));
}

type Built = { readonly ok: true; readonly claims: readonly Record<string, unknown>[] } | { readonly ok: false; readonly key: string; readonly n: number };

/** The body of the save: every row that states something, or the first thing missing from one. */
export function claimsOfRows(rows: readonly ClaimRow[]): Built {
  const claims: Record<string, unknown>[] = [];
  for (const [i, row] of rows.entries()) {
    if (isBlank(row)) continue;
    if (row.nature === '') return { ok: false, key: 'briefs.claims.missingNature', n: i + 1 };
    const amountCents = row.noAmount ? null : centsOf(row.amount);
    if (!row.noAmount && amountCents === null) return { ok: false, key: 'briefs.claims.badAmount', n: i + 1 };
    claims.push({ nature: row.nature, amountCents, ...(row.description.trim() === '' ? {} : { description: row.description.trim() }) });
  }
  return { ok: true, claims };
}

export function ClaimsSection({
  natures,
  rows,
  onChange,
  onSave,
  required,
  fee,
  hasSaved,
  busy,
  dict,
  t,
}: {
  /** the natures of the case card, given by the server: the core's schemas stay out of the browser (CSP: no eval) */
  natures: readonly string[];
  rows: readonly ClaimRow[];
  onChange: (rows: readonly ClaimRow[]) => void;
  onSave: () => void;
  required: boolean;
  fee: ClaimsFee | null;
  hasSaved: boolean;
  busy: boolean;
  dict: Dict;
  t: (key: string, params?: Readonly<Record<string, string | number>>) => string;
}) {
  const patch = (key: number, change: Partial<ClaimRow>) => { onChange(rows.map((r) => (r.key === key ? { ...r, ...change } : r))); };
  const add = () => { onChange([...rows, blank(rows.reduce((max, r) => Math.max(max, r.key), -1) + 1)]); };
  return (
    <section aria-labelledby="brief-claims" className="card px-5 py-6 sm:px-7">
      <h2 id="brief-claims" className="text-xl">{t('briefs.claims.title')}</h2>
      <p className="mt-1 mb-4 text-text-muted">{t(required ? 'briefs.claims.required' : 'briefs.claims.optional')}</p>
      {rows.length === 0 ? <p className="mb-4">{t('briefs.claims.none')}</p> : null}
      {rows.map((row, i) => (
        <fieldset key={row.key} className="mb-4 rounded border border-line px-4 py-4">
          <legend className="px-1 font-semibold">{t('briefs.claims.row', { n: i + 1 })}</legend>
          <div className="grid gap-x-6 sm:grid-cols-2">
            <div className="mb-4">
              <label htmlFor={`claim-nature-${String(row.key)}`} className="mb-1.5 block font-medium text-ink-900">{t('briefs.claims.nature')}</label>
              <select id={`claim-nature-${String(row.key)}`} className={CONTROL} value={row.nature} onChange={(e) => { patch(row.key, { nature: e.target.value }); }}>
                <option value="">{t('filing.choose')}</option>
                {natures.map((n) => (
                  <option key={n} value={n}>{t(`case.claims.nature.${n}`)}</option>
                ))}
              </select>
            </div>
            <div className="mb-4">
              <label htmlFor={`claim-amount-${String(row.key)}`} className="mb-1.5 block font-medium text-ink-900">{t('briefs.claims.amount')}</label>
              <input
                id={`claim-amount-${String(row.key)}`}
                inputMode="decimal"
                dir="ltr"
                maxLength={20}
                aria-describedby={`claim-amount-hint-${String(row.key)}`}
                className={CONTROL}
                disabled={row.noAmount}
                value={row.amount}
                onChange={(e) => { patch(row.key, { amount: e.target.value }); }}
              />
              <p id={`claim-amount-hint-${String(row.key)}`} className="mt-1 text-sm text-text-muted">{t('briefs.claims.amountHint')}</p>
              <label className="mt-2 flex min-h-11 items-center gap-2">
                <input type="checkbox" checked={row.noAmount} onChange={(e) => { patch(row.key, { noAmount: e.target.checked, ...(e.target.checked ? { amount: '' } : {}) }); }} />
                {t('briefs.claims.noAmount')}
              </label>
            </div>
          </div>
          <div className="mb-3">
            <label htmlFor={`claim-basis-${String(row.key)}`} className="mb-1.5 block font-medium text-ink-900">{t('briefs.claims.basis')}</label>
            <input id={`claim-basis-${String(row.key)}`} maxLength={500} className={CONTROL} value={row.description} onChange={(e) => { patch(row.key, { description: e.target.value }); }} />
          </div>
          <Button variant="quiet" disabled={busy} onClick={() => { onChange(rows.filter((r) => r.key !== row.key)); }}>
            {t('briefs.claims.remove', { n: i + 1 })}
          </Button>
        </fieldset>
      ))}
      <div className="flex flex-wrap gap-3">
        <Button variant="secondary" disabled={busy} onClick={add}>{t('briefs.claims.add')}</Button>
        <Button variant="secondary" disabled={busy} onClick={onSave}>{t('briefs.claims.save')}</Button>
      </div>
      {hasSaved ? (
        <div className="mt-6" data-testid="claims-fee">
          <h3 className="mb-2 text-base font-semibold">{t('briefs.claims.fee')}</h3>
          {fee ? (
            <>
              <FeeTable lines={fee.lines} totalCents={fee.totalCents} dict={dict} t={t} />
              {fee.uncertain ? <p className="mt-3 text-elapsed">{t('common.provisionalValue')}: {t('filing.fee.uncertainWhy')}</p> : null}
              <p className="mt-3 text-sm text-text-muted">{t('briefs.pay.amount', { amount: money(dict, fee.totalCents) })}</p>
            </>
          ) : (
            <p className="text-elapsed">{t('filing.fee.unavailable')}</p>
          )}
        </div>
      ) : null}
    </section>
  );
}
