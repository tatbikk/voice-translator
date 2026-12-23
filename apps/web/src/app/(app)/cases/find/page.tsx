import { formatCaseNumber, moroccoDay, parseCaseNumberParts } from '@mahkama/core';
import type { Metadata } from 'next';
import { dictionary } from '@/i18n/dictionary';
import { translator } from '@/i18n/translate';
import { AppearanceForm } from '@/components/briefs/AppearanceForm';
import { Frame } from '@/components/shell/Frames';
import { confirmLines } from '@/components/shell/action-lines';
import { Button, ButtonLink } from '@/components/ui/Button';
import { CourtOptions } from '@/components/ui/CourtOptions';
import { Field, SelectInput, TextInput } from '@/components/ui/Field';
import { Notice } from '@/components/ui/Notice';
import { PageHeader } from '@/components/ui/PageHeader';
import { ProvisionalMark } from '@/components/ui/ProvisionalMark';
import { openableFile } from '@/server/appearances/find';
import { clock } from '@/server/clock';
import { judicialMapInForce } from '@/server/courts/judicial-map';
import { screenMetadata } from '@/server/page-metadata';
import { requirePage } from '@/server/permissions/guard';
import { publicCourts } from '@/server/public/service';

export const generateMetadata = (): Promise<Metadata> => screenMetadata('screens.cases-find');

type Params = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (typeof v === 'string' ? v : '');

// «البحث عن ملف» (conception row ت-101): the lawyer names a file by its court and number. A file his account may open is
// opened; for any other, existing or not, the answer is the same, and it offers «الإدلاء بالنيابة» (decision 100). A plain GET
// form: the search works without script; the appearance is the form below it, signed.
export default async function FindCasePage({ searchParams }: { searchParams: Promise<Params> }) {
  const context = await requirePage('cases.find', 'counsel.appearance.file');
  const t = translator(context.locale);
  const params = await searchParams;
  const groups = await publicCourts();
  const courts = groups.flatMap((g) => g.courts);
  const query = { courtId: one(params.courtId), number: one(params.number), code: one(params.code), year: one(params.year) };
  const submitted = query.courtId !== '' || query.number !== '';
  const now = clock.now();
  const number = submitted ? parseCaseNumberParts(query.number, query.code, query.year) : null;
  const court = courts.find((c) => c.id === query.courtId);
  const uncertain = judicialMapInForce(moroccoDay(now))?.uncertain === true;
  const opened = submitted && number && court ? await openableFile(context.subject, { mode: context.mode, demoToolsEnabled: context.demoToolsEnabled, now }, court.id, number) : null;
  const dict = dictionary(context.locale, ['errors.', 'common.', 'appearance.', 'case.act.secret', 'exchange.receipt.']);
  return (
    <Frame context={context}>
      <PageHeader title={t('screens.cases-find')} intro={t('find.intro')} />
      <form method="get" action="/cases/find" className="card max-w-2xl px-5 py-6 sm:px-7">
        <Field id="courtId" label={t('terms.court')}>
          <SelectInput id="courtId" defaultValue={query.courtId} required>
            <option value="" disabled>
              {t('terms.court')}
            </option>
            <CourtOptions groups={groups.map((g) => ({ label: t(`courts.category.${g.category}`), courts: g.courts }))} />
          </SelectInput>
          {uncertain ? <ProvisionalMark block text={t('common.provisionalValue')} /> : null}
        </Field>
        <p className="mb-3 text-sm text-text-muted">{t('find.hint')}</p>
        {/* The number reads left to right (number, code, year); each label stays on the right. */}
        <div className="grid grid-cols-3 gap-3" dir="ltr">
          <div dir="rtl">
            <Field id="number" label={t('terms.caseSerial')}>
              <TextInput id="number" dir="ltr" inputMode="numeric" defaultValue={query.number} maxLength={6} required />
            </Field>
          </div>
          <div dir="rtl">
            <Field id="code" label={t('terms.caseCode')}>
              <TextInput id="code" dir="ltr" inputMode="numeric" defaultValue={query.code} maxLength={4} required />
            </Field>
          </div>
          <div dir="rtl">
            <Field id="year" label={t('terms.caseYear')}>
              <TextInput id="year" dir="ltr" inputMode="numeric" defaultValue={query.year} maxLength={4} required />
            </Field>
          </div>
        </div>
        <Button type="submit">{t('find.submit')}</Button>
      </form>
      <div className="mt-8 max-w-2xl">
        {submitted && (!number || !court) ? <Notice tone="warning" live>{t('find.invalid')}</Notice> : null}
        {opened ? (
          <div className="space-y-4">
            <Notice tone="success" live>{t('find.opened')}</Notice>
            <ButtonLink href={`/cases/${opened}`} variant="primary">{t('find.open')}</ButtonLink>
          </div>
        ) : null}
        {/* Also once the file is open to him: he may appear for another party of the same side (lot 4ل). */}
        {submitted && number && court ? (
          <div className={opened ? 'mt-8 space-y-6' : 'space-y-6'}>
            {opened ? <p>{t('find.another')}</p> : <Notice tone="info" live>{t('find.notOpen')}</Notice>}
            <AppearanceForm
              courtId={court.id}
              courtName={court.name}
              numberText={formatCaseNumber(number)}
              number={number.number}
              code={number.code}
              year={number.year}
              lines={confirmLines(t, 'counsel.appearance.file')}
              title={t('appearance.title')}
              dict={dict}
              changeHref="/cases/find"
            />
          </div>
        ) : null}
      </div>
    </Frame>
  );
}
