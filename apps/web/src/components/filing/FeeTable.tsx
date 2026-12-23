import { money, type Dict } from '@/components/client/messages';

// The lines of a court fee and their total, each with its basis and, where a value is unsettled, its mark (rule 5 of the
// prompt): the fee of a case application and that of the claims filed in the course of a case show the same table. A rate is
// written with the decimal comma, the dot being the thousands separator (glossary, rule 7).

interface Line {
  readonly kind: string;
  readonly amountCents: number;
  readonly baseCents: number | null;
  readonly rateBasisPoints: number | null;
  readonly basis: string;
  readonly claimNature: string | null;
  readonly uncertain: boolean;
}

export function FeeTable({ lines, totalCents, dict, t }: { lines: readonly Line[]; totalCents: number; dict: Dict; t: (key: string, params?: Readonly<Record<string, string | number>>) => string }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-start">
        <caption className="sr-only">{t('filing.fee.caption')}</caption>
        <thead>
          <tr className="border-b border-line-strong">
            <th scope="col" className="px-2 py-2 text-start">{t('filing.fee.columns.line')}</th>
            <th scope="col" className="px-2 py-2 text-start">{t('filing.fee.columns.base')}</th>
            <th scope="col" className="px-2 py-2 text-start">{t('filing.fee.columns.amount')}</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((line, i) => (
            <tr key={`${line.kind}:${String(i)}`} className="border-b border-line">
              <th scope="row" className="px-2 py-2 text-start font-normal">
                {t(line.basis, line.claimNature ? { claim: t(`case.claims.nature.${line.claimNature}`) } : {})}
                {line.rateBasisPoints !== null ? ` (${t('filing.fee.rate', { rate: (line.rateBasisPoints / 100).toString().replace('.', ',') })})` : ''}
                {line.uncertain ? <span className="block text-sm text-elapsed">{t('common.provisionalValue')}</span> : null}
              </th>
              <td className="px-2 py-2">{line.baseCents === null ? '—' : money(dict, line.baseCents)}</td>
              <td className="px-2 py-2">{money(dict, line.amountCents)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row" className="px-2 py-3 text-start">{t('filing.fee.total')}</th>
            <td />
            <td className="px-2 py-3 font-semibold">{money(dict, totalCents)}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}
