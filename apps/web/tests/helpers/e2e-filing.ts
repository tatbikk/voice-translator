// The filing of the model case through the six screens of «دعوى جديدة», shared by the Phase 2 filing spec and the
// acceptance path of Phase 3 (model-case-service.spec.ts).
import { expect, type Page } from '@playwright/test';
import { DEMO_COURTS } from '../../src/cli/seed-data/accounts';
import { MODEL_CASE, MODEL_CASE_APPLICATION_TEXT } from '../acceptance/model-case-filing.fixture';
import { FILING, FORMS, LISTS, OFFICES, PAGE_TITLES } from './labels';
import { secrets } from './e2e';

export const PDF = (note: string) => Buffer.from(`%PDF-1.4\n% ${note}\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n`, 'latin1');

/** The confirmation window of an act (an alert dialog, as in the other specs). */
export const dialogOf = (page: Page) => page.getByRole('alertdialog').or(page.getByRole('dialog')).first();

export async function next(page: Page, step: number, steps: readonly string[] = FILING.steps): Promise<void> {
  await page.getByRole('button', { name: FILING.next }).click();
  await expect(page.getByRole('heading', { level: 2, name: steps[step] ?? '' })).toBeVisible();
}

/** The six screens of «دعوى جديدة» for the model case; returns the receipt page's text. */
export async function fileModelCase(page: Page, options: { readonly bailiffName?: string } = {}): Promise<string> {
  await page.goto('/filings');
  await expect(page.getByRole('heading', { level: 1 })).toContainText(PAGE_TITLES.filings);
  await page.getByRole('button', { name: FILING.newCase }).click();
  await expect(page).toHaveURL(/\/filings\/[0-9a-f-]{36}/);
  await expect(page.getByText(FILING.demoNotice)).toBeVisible();

  // 1. Case type and the suggested court.
  await expect(page.getByRole('heading', { level: 2, name: FILING.steps[0] })).toBeVisible();
  await page.getByLabel(FILING.caseType).selectOption('8201');
  await page.getByLabel(FILING.defendantLocality).selectOption('casablanca');
  await page.getByRole('button', { name: FILING.save }).click();
  const suggested = page.getByRole('region', { name: FILING.suggestedCourt });
  await expect(suggested).toContainText(DEMO_COURTS.firstInstance.name);
  await expect(suggested).toContainText(/66/);
  await expect(page.getByLabel(FILING.court)).toHaveValue(/[0-9a-f-]{36}/);
  // Decision 134: the courts of the judicial map, grouped by category; a filter narrows the list by name.
  const courtSelect = page.getByLabel(FILING.court);
  await expect(courtSelect.locator('optgroup')).toHaveCount(FILING.courtGroups.length);
  for (const [i, label] of FILING.courtGroups.entries()) await expect(courtSelect.locator('optgroup').nth(i)).toHaveAttribute('label', label);
  await expect(courtSelect.locator('optgroup').first().locator('option')).not.toHaveCount(0);
  await page.getByLabel(FILING.courtFilter).fill('أكادير');
  await expect(courtSelect.locator('option', { hasText: 'أكادير' })).not.toHaveCount(0);
  await expect(courtSelect.locator('option', { hasText: 'طنجة' })).toHaveCount(0);
  // the court chosen stays offered whatever the filter says
  await expect(courtSelect.locator('option', { hasText: DEMO_COURTS.firstInstance.name })).toHaveCount(1);
  // the count read out is that of the courts that match, not the court chosen kept beside them (review F3-R-19)
  const matching = await courtSelect.locator('option', { hasText: 'أكادير' }).count();
  await expect(page.getByText(FILING.courtFilterCount)).toHaveText(new RegExp(`\\D${String(matching)}$`));
  await page.getByLabel(FILING.courtFilter).fill('');
  await next(page, 1);

  // 2. The application, pasted; the platform prepares its fixed copy. Pasting and a Word document come first, as the
  // conception prefers them, and pasting is the default; a PDF is filed as it is (project plan, «مطابقة ما بني»).
  await expect(page.getByText(FILING.applicationPreferred)).toBeVisible();
  await expect(page.getByText(FILING.applicationPdfAsIs)).toBeVisible();
  const modes = page.getByRole('group', { name: FILING.applicationMode }).getByRole('radio');
  await expect(modes).toHaveCount(2);
  await expect(modes.first()).toHaveAccessibleName(FILING.pasteText);
  await expect(modes.first()).toBeChecked();
  await page.getByRole('radio', { name: FILING.pasteText }).check();
  await page.getByLabel(FILING.applicationText).fill(MODEL_CASE_APPLICATION_TEXT);
  await page.getByRole('button', { name: FILING.save }).click();
  await expect(page.getByText(FILING.fixedCopyReady)).toBeVisible({ timeout: 60_000 });
  await next(page, 2);

  // 3. The case card: the two companies from the simulated register, the guarantor by hand, the claims.
  for (const [index, party] of MODEL_CASE.parties.entries()) {
    if (index > 0) await page.getByRole('button', { name: FILING.addParty }).click();
    const block = page.getByRole('group', { name: new RegExp(`الطرف ${String(index + 1)}`) });
    await block.getByLabel('مركز الطرف في الدعوى').selectOption(party.side);
    await block.getByLabel('نوع الشخص').selectOption(party.personKind);
    if (party.idNumber?.startsWith('RC-')) {
      await block.getByLabel(FILING.registerNumber).fill(party.idNumber);
      await block.getByRole('button', { name: FILING.lookupRegister }).click();
      await expect(block.getByText(FILING.simulatedSource, { exact: true })).toBeVisible();
      await expect(block.getByLabel('الاسم')).toHaveValue(party.name);
    } else {
      await block.getByLabel('الاسم').fill(party.name);
      // The card number of a natural person: the key of the national card's database for a later look-up (art. 86).
      if (party.idNumber) await block.getByLabel(FILING.idNumber, { exact: true }).fill(party.idNumber);
      // «الموطن» or «محل الإقامة» (art. 77, G012), the address, and its locality from the list of the
      // first screen (independent review IR-08): the guarantor of the model case is domiciled in Casablanca.
      const kind = block.getByRole('group', { name: 'الموطن أو محل الإقامة' });
      await expect(kind.getByRole('radio', { name: 'الموطن', exact: true })).toBeChecked();
      await expect(kind.getByRole('radio', { name: 'محل الإقامة', exact: true })).not.toBeChecked();
      await block.getByLabel('العنوان', { exact: true }).fill(party.domicile?.value ?? '');
      await block.getByLabel('المدينة', { exact: true }).selectOption(party.domicile?.locality ?? '');
      // «البلد», required once «خارج تراب المملكة» is chosen (review of IR-08), is not asked of an address in the Kingdom.
      await expect(block.getByLabel(/^البلد/)).toHaveCount(0);
    }
    if (party.quality) await block.getByLabel('صفة الطرف').fill(party.quality);
    if (party.email) await block.getByLabel('البريد الإلكتروني').fill(party.email);
    // A new plaintiff of an electronic filing starts with the filing lawyer as its counsel (decision 67):
    // the box is found ticked, nothing is clicked; no other side is offered it.
    const counsel = block.getByLabel('ينوب المحامي المودع عن هذا الطرف');
    if (party.side === 'PLAINTIFF') await expect(counsel).toBeChecked({ checked: party.representedByFiler === true });
    else await expect(counsel).toHaveCount(0);
  }
  await page.getByLabel('موجز الموضوع والوقائع والأسباب').fill(MODEL_CASE.summary);
  for (const [index, claim] of MODEL_CASE.claims.entries()) {
    if (index > 0) await page.getByRole('button', { name: FILING.addClaim }).click();
    const block = page.getByRole('group', { name: new RegExp(`الطلب ${String(index + 1)}`) });
    await block.getByLabel('طبيعة الطلب').selectOption(claim.nature);
    if (claim.amountCents !== null) await block.getByLabel('المبلغ بالدرهم').fill(String(claim.amountCents / 100));
  }
  for (const box of await page.getByRole('checkbox', { name: FILING.conforms }).all()) await box.check();
  await page.getByRole('button', { name: FILING.save }).click();
  await next(page, 3);

  // 4. The exhibits, each with its declared nature (art. 631).
  for (const [title, nature] of [
    ['عقد التوريد', 'ORIGINAL'],
    ['الفواتير الست', 'CERTIFIED_COPY'],
  ] as const) {
    await page.getByLabel(FILING.addExhibit).setInputFiles({ name: `${title}.pdf`, mimeType: 'application/pdf', buffer: PDF(title) });
    const row = page.getByRole('group', { name: new RegExp(title) });
    await expect(row).toBeVisible();
    await row.getByLabel('نوعية الوثيقة').selectOption(nature);
  }
  await page.getByRole('button', { name: FILING.save }).click();
  await next(page, 4);

  // 5. «فحص المقال والتوقيع»: the check before signature warns about the defendant's e-mail, the bailiff,
  // then the signature (decision 120). Nothing is registered yet: on to the fee.
  const checks = page.getByRole('region', { name: FILING.checks });
  await expect(checks).toContainText('البريد الإلكتروني');
  // Before the signature, «أداء الرسوم القضائية» is closed and says why (decision 120; review C115-08).
  await next(page, 5);
  await expect(page.getByText(FILING.notSigned)).toBeVisible();
  await expect(page.getByRole('button', { name: FILING.pay })).toBeDisabled();
  await page.getByRole('navigation', { name: FILING.stepsNav }).getByRole('link', { name: FILING.steps[4] }).click();
  await expect(page.getByRole('heading', { level: 2, name: FILING.steps[4] })).toBeVisible();
  if (options.bailiffName) await page.getByLabel(FILING.bailiff).selectOption({ label: options.bailiffName });
  else await page.getByLabel(FILING.bailiff).selectOption({ index: 1 });
  await page.getByLabel(FILING.signingSecret).fill(secrets().seedPassword);
  await page.getByRole('button', { name: FILING.signAndFile }).click();
  const dialog = dialogOf(page);
  await expect(dialog).toContainText(/76/);
  await dialog.getByRole('button', { name: FORMS.account.confirm }).click();

  // 6. The court fee, detailed with its basis, then the simulated payment page, whose success registers the file.
  await expect(page.getByRole('heading', { level: 2, name: FILING.steps[5] })).toBeVisible();
  const fee = page.getByRole('region', { name: FILING.steps[5] });
  await expect(fee).toContainText(/5[.\u202F\u00A0 ]?570/);
  await expect(fee).toContainText(FILING.uncertain);
  await expect(fee).toContainText(FILING.registersOnSuccess);
  await page.getByRole('button', { name: FILING.pay }).click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText(PAGE_TITLES.payment);
  await expect(page.locator('main')).toContainText(FILING.registersOnSuccess);
  // The amount rests on rates not checked on the official text: the mark goes with it (independent review IR-26).
  await expect(page.locator('main')).toContainText(/5[.\u202F\u00A0 ]?570/);
  await expect(page.locator('main')).toContainText(FILING.uncertain);
  await expect(page.getByRole('button', { name: FILING.fail })).toBeVisible();
  await expect(page.getByRole('button', { name: FILING.cancel })).toBeVisible();
  await page.getByRole('button', { name: FILING.succeed }).click();
  await expect(page.getByRole('heading', { name: FILING.paymentReceipt })).toBeVisible();
  const paid = page.getByRole('region', { name: FILING.paymentReceipt });
  await expect(paid).toContainText(FILING.uncertain);
  // No second step: the file is registered, and «وصل الإيداع» is one link away.
  await expect(paid).toContainText(FILING.registered);
  await paid.getByRole('link', { name: FILING.filingReceipt, exact: true }).click();

  await expect(page.getByRole('heading', { level: 1 })).toContainText(PAGE_TITLES.receipt);
  const receipt = page.locator('main');
  await expect(receipt).toContainText(/\d+\/8201\/\d{4}/);
  await expect(receipt).toContainText(/[0-9a-f]{64}/);
  await expect(receipt).toContainText(FILING.natures.ORIGINAL);
  await expect(receipt).toContainText(FILING.natures.CERTIFIED_COPY);
  // «وصل الإيداع» shows the fee paid with its mark (independent review IR-26).
  await expect(receipt).toContainText(/5[.\u202F\u00A0 ]?570/);
  await expect(receipt).toContainText(FILING.uncertain);
  return (await receipt.textContent()) ?? '';
}


/** The article of «الملفات الواردة» of the given file, following the pages of the list until it is found. */
export async function incomingArticle(page: Page, caseNumber: string) {
  const incoming = page.getByRole('region', { name: OFFICES.incoming });
  // The whole number: «2/8201/2026» is not found in «12/8201/2026».
  const exactly = new RegExp(`(?<!\\d)${caseNumber.replaceAll('/', '\\/')}(?!\\d)`);
  for (let turn = 0; turn < 20; turn += 1) {
    const article = incoming.getByRole('article').filter({ hasText: exactly });
    if ((await article.count()) > 0) return article.first();
    const next = page.getByRole('link', { name: LISTS.next }).first();
    if ((await next.count()) === 0) break;
    const href = (await next.getAttribute('href')) ?? '';
    await next.click();
    await page.waitForURL((url) => `${url.pathname}${url.search}` === href);
    await expect(page.getByRole('heading', { level: 1 })).toContainText(PAGE_TITLES.registry);
  }
  throw new Error(`the filed case ${caseNumber} is not among «${OFFICES.incoming}»`);
}

