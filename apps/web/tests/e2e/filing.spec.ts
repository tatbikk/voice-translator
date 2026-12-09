// Phase 2 acceptance, in the browser (docs/phases/phase-2.md):
//   1. the plaintiff's lawyer files the model case from the first screen of
//      «دعوى جديدة» to «وصل الإيداع», through the simulated payment page;
//   2. the file is registered, and its timeline records that the referrals
//      were reviewed and none was due;
//   3. the registry clerk finds it among «الملفات الواردة» (by its number, the
//      list coming the oldest first, a page at a time) with three buttons
//      and no button to reject the application, stamps it, and files a paper
//      application; the cashier sees the payment; the prosecution sees its
//      referrals by ground.
//   4. a litigant without a lawyer files for himself a case of the oral procedure
//      (decision 120, lot 3): the first screen tells him what he may file alone,
//      his card opens with himself as the plaintiff, he declares his acceptance of
//      electronic service (art. 627), signs, pays, and opens his file.
// The full path runs on the desktop project; the phone project walks the
// same path for the lawyer (the study wants every interface usable on a phone).
import { expect, test, type Page } from '@playwright/test';
import { DEMO_ACCOUNTS, DEMO_COURTS, demoEmail } from '../../src/cli/seed-data/accounts';
import { MODEL_CASE, MODEL_CASE_APPLICATION_TEXT } from '../acceptance/model-case-filing.fixture';
import { expectAccessible, loginUi, monitor, expectNoViolation, passGateUi, secrets, useOwnAddress } from '../helpers/e2e';
import { FILING, FORMS, LISTS, OFFICES, PAGE_TITLES } from '../helpers/labels';

const account = (key: string) => {
  const found = DEMO_ACCOUNTS.find((a) => a.email === demoEmail(key));
  if (!found) throw new Error(`no seeded account ${key}`);
  return found;
};

const PDF = (note: string) => Buffer.from(`%PDF-1.4\n% ${note}\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n`, 'latin1');

/**
 * The number of the file each project's lawyer filed in the first test, so that
 * the registry stamps that file and no other (review of the IR-11 fix: the
 * incoming files come the oldest first, and the first one is a demo file).
 */
const filedNumbers = new Map<string, string>();

/** The article of «الملفات الواردة» of the given file, following the pages of the list until it is found. */
async function incomingArticle(page: Page, caseNumber: string) {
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

/** The confirmation window of an act (an alert dialog, as in the other specs). */
const dialogOf = (page: Page) => page.getByRole('alertdialog').or(page.getByRole('dialog')).first();

async function next(page: Page, step: number, steps: readonly string[] = FILING.steps): Promise<void> {
  await page.getByRole('button', { name: FILING.next }).click();
  await expect(page.getByRole('heading', { level: 2, name: steps[step] ?? '' })).toBeVisible();
}

/** The six screens of «دعوى جديدة» for the model case; returns the receipt page's text. */
async function fileModelCase(page: Page): Promise<string> {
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
  await page.getByLabel(FILING.bailiff).selectOption({ index: 1 });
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

test.describe('the filing and the registration (Phase 2)', () => {
  test('the plaintiff’s lawyer files the model case from the first screen to the receipt', async ({ page, context }, info) => {
    await useOwnAddress(context);
    const mon = await monitor(context, page);
    await passGateUi(page, '/login');
    await loginUi(page, account('lawyer.plaintiff'));
    const receipt = await fileModelCase(page);
    const number = /(\d+)\/8201\/(\d{4})/.exec(receipt);
    expect(number).not.toBeNull();
    filedNumbers.set(info.project.name, number?.[0] ?? '');
    await page.screenshot({ path: info.outputPath('receipt.png'), fullPage: true });
    await expectAccessible(page, 'filing receipt');
    await expectNoViolation(page, mon, 'filing path');

    // The file is registered at once, and its timeline records the review of referrals.
    await page.getByRole('link', { name: /صفحة الملف/ }).click();
    await expect(page.getByRole('heading', { level: 1 })).toContainText(PAGE_TITLES.caseFile);
    await expect(page.locator('main')).toContainText('مقيد');
    // The model case calls for no referral, and the file says so (study, «ولم يجد موجبا للإحالة»).
    await expect(page.locator('main')).toContainText('مراجعة الإحالات الواجبة: لم يوجد موجب للإحالة');
  });

  test('the registry finds two buttons and none to reject nor to reclassify, stamps the file, and files a paper application', async ({ page, context }) => {
    test.skip(test.info().project.name !== 'desktop', 'one registry run per suite (code issuance cap)');
    await useOwnAddress(context);
    await passGateUi(page, '/login');
    await loginUi(page, account('clerk.registration'));
    await page.goto('/registry');
    await expect(page.getByRole('heading', { level: 1 })).toContainText(PAGE_TITLES.registry);
    // The file the lawyer filed in the first test, not the first of the list (the oldest, a demo file).
    const filed = filedNumbers.get('desktop');
    expect(filed, 'the first test files the model case on the desktop project').toBeTruthy();
    const first = await incomingArticle(page, filed ?? '');
    await expect(first).toBeVisible();
    await expect(first.getByText(OFFICES.caseCard)).toBeVisible();
    // The fee paid rests on rates not checked on the official text: the card says so (independent review IR-26).
    await expect(first).toContainText(FILING.uncertain);
    await expect(first.getByRole('button', { name: OFFICES.stamp })).toBeVisible();
    await expect(first.getByRole('button', { name: OFFICES.noteToJudge })).toBeVisible();
    // «تصحيح التصنيف» was removed by decision 120: the code of a numbered file never changes.
    await expect(page.getByRole('button', { name: OFFICES.reclassify })).toHaveCount(0);
    await expect(first.getByRole('button')).toHaveCount(2);
    await expect(page.getByRole('button', { name: /رد المقال|رفض المقال|رد|رفض/ })).toHaveCount(0);

    await first.getByRole('button', { name: OFFICES.stamp }).click();
    await dialogOf(page).getByRole('button', { name: FORMS.account.confirm }).click();
    await expect(page.getByRole('alertdialog')).toHaveCount(0);

    // «إيداع ورقي»: the scan, its page count and the place of its paper original.
    await page.getByRole('button', { name: OFFICES.paperFiling }).click();
    await expect(page).toHaveURL(/\/filings\/[0-9a-f-]{36}/);
    await expect(page.getByText(FILING.demoNotice)).toBeVisible();
    await page.getByLabel(FILING.caseType).selectOption('8201');
    await page.getByRole('button', { name: FILING.save }).click();
    await next(page, 1, FILING.paperSteps);
    await page.getByLabel(FILING.uploadFile).setInputFiles({ name: 'scan.pdf', mimeType: 'application/pdf', buffer: PDF('paper application scan') });
    await page.getByLabel(FILING.pages).fill('3');
    await page.getByLabel(FILING.originalLocation).fill('خزانة مكتب التقييد، الرف 2');
    await page.getByRole('button', { name: FILING.save }).click();
    await expect(page.getByRole('heading', { level: 2, name: FILING.paperSteps[1] })).toBeVisible();
    await next(page, 2, FILING.paperSteps);

    // 3. The card the clerk authenticates with the depositor: typed by hand.
    const plaintiff = page.getByRole('group', { name: /الطرف 1/ });
    await plaintiff.getByLabel('مركز الطرف في الدعوى').selectOption('PLAINTIFF');
    await plaintiff.getByLabel('نوع الشخص').selectOption('NATURAL');
    await plaintiff.getByLabel('الاسم').fill('السيد عين');
    await page.getByRole('button', { name: FILING.addParty }).click();
    const defendant = page.getByRole('group', { name: /الطرف 2/ });
    await defendant.getByLabel('مركز الطرف في الدعوى').selectOption('DEFENDANT');
    await defendant.getByLabel('الاسم').fill('شركة غين للخدمات');
    await page.getByLabel('موجز الموضوع والوقائع والأسباب').fill('يطالب المدعي بثمن خدمات أداها للمدعى عليها ولم تؤده.');
    const claim = page.getByRole('group', { name: /الطلب 1/ });
    await claim.getByLabel('طبيعة الطلب').selectOption('DEBT');
    await claim.getByLabel('المبلغ بالدرهم').fill('20000');
    for (const box of await page.getByRole('checkbox', { name: FILING.conforms }).all()) await box.check();
    await page.getByRole('button', { name: FILING.save }).click();
    await next(page, 3, FILING.paperSteps);
    await next(page, 4, FILING.paperSteps);

    // 5. The depositor first, then the fee at the court's counter (decision 60).
    await page.getByLabel('اسم المودع').fill('السيد فاء');
    await page.getByRole('button', { name: FILING.save }).click();
    await expect(page.getByRole('button', { name: FILING.pay })).toBeEnabled();
    await page.getByRole('button', { name: FILING.pay }).click();
    await expect(page.getByRole('heading', { level: 1 })).toContainText(PAGE_TITLES.payment);
    await page.getByRole('button', { name: FILING.succeed }).click();
    await expect(page.getByRole('heading', { name: FILING.paymentReceipt })).toBeVisible();
    await page.getByRole('link', { name: FILING.backToDraft }).click();

    // 6. The clerk authenticates the card and hands over the receipt: no electronic signature (decision 59).
    await expect(page.getByRole('heading', { level: 2, name: FILING.paperSteps[5] })).toBeVisible();
    await page.getByRole('button', { name: FILING.paperFile }).click();
    await dialogOf(page).getByRole('button', { name: FORMS.account.confirm }).click();
    await expect(page.getByRole('heading', { level: 1 })).toContainText(PAGE_TITLES.receipt);
    await expect(page.locator('main')).toContainText(/\d+\/8201\/\d{4}/);

    // The clerk lists the paper drafts, and is offered no button he does not hold.
    await page.goto('/filings');
    await expect(page.getByRole('heading', { level: 1 })).toContainText(PAGE_TITLES.filings);
    await expect(page.getByRole('button', { name: FILING.newCase })).toHaveCount(0);
  });

  test('a litigant without a lawyer files for himself a case of the oral procedure, and opens his file', async ({ page, context }) => {
    test.skip(test.info().project.name !== 'desktop', 'one litigant run per suite (code issuance cap)');
    await useOwnAddress(context);
    const mon = await monitor(context, page);
    await passGateUi(page, '/login');
    await loginUi(page, account('litigant.self'));
    // Her space's own entry, not an address typed (review C115-08).
    await page.getByRole('navigation', { name: FILING.mainNav }).getByRole('link', { name: FILING.filingsNav, exact: true }).click();
    await expect(page.getByRole('heading', { level: 1 })).toContainText(PAGE_TITLES.filings);
    await page.getByRole('button', { name: FILING.newCase }).click();
    await expect(page).toHaveURL(/\/filings\/[0-9a-f-]{36}/);

    // 1. What he may file himself, read from the dated tables; a case of the oral procedure before the general court.
    const allowed = page.getByRole('region', { name: FILING.selfFiling });
    await expect(allowed).toContainText(/38/);
    await expect(allowed).toContainText('قضية متعلقة بالحالة المدنية');
    await expect(allowed).toContainText(/10[.\u202F\u00A0 ]?000/);
    await page.getByLabel(FILING.caseType).selectOption('1602');
    await page.getByLabel(FILING.court).selectOption({ label: DEMO_COURTS.general.name });
    await page.getByRole('button', { name: FILING.save }).click();
    await expect(page.getByLabel(FILING.court)).toHaveValue(/[0-9a-f-]{36}/);
    await next(page, 1);

    // 2. The application, pasted.
    await page.getByLabel(FILING.applicationText).fill('تلتمس المدعية الحكم على المدعى عليه بأداء نفقتها.');
    await page.getByRole('button', { name: FILING.save }).click();
    await expect(page.getByText(FILING.fixedCopyReady)).toBeVisible({ timeout: 60_000 });
    await next(page, 2);

    // 3. The card opens with herself as the plaintiff, her name from her account, which she does not change.
    const self = page.getByRole('group', { name: /الطرف 1/ });
    await expect(self.getByLabel('الاسم')).toHaveValue('السيدة هاء لام');
    await expect(self.getByLabel('الاسم')).toHaveAttribute('readonly', '');
    await expect(self.getByLabel(FILING.selfPlaintiff)).toBeChecked();
    // The commercial register is not hers to look up (memo row 40).
    await expect(page.getByRole('button', { name: FILING.lookupRegister })).toHaveCount(0);
    await page.getByRole('button', { name: FILING.addParty }).click();
    const defendant = page.getByRole('group', { name: /الطرف 2/ });
    await defendant.getByLabel('مركز الطرف في الدعوى').selectOption('DEFENDANT');
    await defendant.getByLabel('نوع الشخص').selectOption('NATURAL');
    await defendant.getByLabel('الاسم').fill('السيد عين لام');
    await page.getByLabel('موجز الموضوع والوقائع والأسباب').fill('تطالب المدعية بنفقتها.');
    await page.getByRole('group', { name: /الطلب 1/ }).getByLabel('طبيعة الطلب').selectOption('OTHER');
    for (const box of await page.getByRole('checkbox', { name: FILING.conforms }).all()) await box.check();
    await page.getByRole('button', { name: FILING.save }).click();
    await next(page, 3);
    await next(page, 4);

    // 5. Nothing blocks: a lawyer is not mandatory in the oral procedure. The declaration of art. 627 is hers to tick.
    const checks = page.getByRole('region', { name: FILING.checks });
    await expect(checks).not.toContainText('يلزم المحامي');
    const declaration = page.getByLabel(FILING.eServiceDeclaration);
    await expect(declaration).not.toBeChecked();
    // What the declaration entails, and the e-mail and phone it names, those of her account (review C115-03).
    const eService = page.getByRole('group', { name: 'التصريح بقبول التبليغ الإلكتروني' });
    await expect(eService).toContainText(FILING.eServiceEffects);
    await expect(eService).toContainText(account('litigant.self').email);
    await page.getByLabel(FILING.signingSecret).fill(secrets().seedPassword);
    await expect(page.getByRole('button', { name: FILING.signAndFile })).toBeDisabled();
    await declaration.check();
    await page.getByRole('button', { name: FILING.signAndFile }).click();
    await dialogOf(page).getByRole('button', { name: FORMS.account.confirm }).click();

    // 6. «أداء الرسوم القضائية», whose success registers the file; then her file.
    await expect(page.getByRole('heading', { level: 2, name: FILING.steps[5] })).toBeVisible();
    await page.getByRole('button', { name: FILING.pay }).click();
    await page.getByRole('button', { name: FILING.succeed }).click();
    const paid = page.getByRole('region', { name: FILING.paymentReceipt });
    await expect(paid).toContainText(FILING.registered);
    await paid.getByRole('link', { name: FILING.filingReceipt, exact: true }).click();
    await expect(page.getByRole('heading', { level: 1 })).toContainText(PAGE_TITLES.receipt);
    await expect(page.locator('main')).toContainText(/\d+\/1602\/\d{4}/);
    await expectNoViolation(page, mon, 'litigant filing path');
    await page.getByRole('link', { name: /صفحة الملف/ }).click();
    await expect(page.getByRole('heading', { level: 1 })).toContainText(PAGE_TITLES.caseFile);
    await expect(page.locator('main')).toContainText('مقيد');

    // A civil case above the ceiling of art. 30: «فحص المقال» says a lawyer is required, and nothing is signed (review C115-08).
    await page.getByRole('navigation', { name: FILING.mainNav }).getByRole('link', { name: FILING.filingsNav, exact: true }).click();
    await page.getByRole('button', { name: FILING.newCase }).click();
    await expect(page).toHaveURL(/\/filings\/[0-9a-f-]{36}/);
    await page.getByLabel(FILING.caseType).selectOption('1201');
    await page.getByLabel(FILING.court).selectOption({ label: DEMO_COURTS.general.name });
    await page.getByRole('button', { name: FILING.save }).click();
    await expect(page.getByLabel(FILING.court)).toHaveValue(/[0-9a-f-]{36}/);
    await next(page, 1);
    await page.getByLabel(FILING.applicationText).fill('تلتمس المدعية الحكم على المدعى عليه بأداء دين قدره عشرون ألف درهم.');
    await page.getByRole('button', { name: FILING.save }).click();
    await expect(page.getByText(FILING.fixedCopyReady)).toBeVisible({ timeout: 60_000 });
    await next(page, 2);
    await page.getByRole('button', { name: FILING.addParty }).click();
    const debtor = page.getByRole('group', { name: /الطرف 2/ });
    await debtor.getByLabel('مركز الطرف في الدعوى').selectOption('DEFENDANT');
    await debtor.getByLabel('نوع الشخص').selectOption('NATURAL');
    await debtor.getByLabel('الاسم').fill('السيد عين لام');
    await page.getByLabel('موجز الموضوع والوقائع والأسباب').fill('تطالب المدعية بدين لم يؤد.');
    const debt = page.getByRole('group', { name: /الطلب 1/ });
    await debt.getByLabel('طبيعة الطلب').selectOption('DEBT');
    await debt.getByLabel('المبلغ بالدرهم').fill('20000');
    for (const box of await page.getByRole('checkbox', { name: FILING.conforms }).all()) await box.check();
    await page.getByRole('button', { name: FILING.save }).click();
    await next(page, 3);
    await next(page, 4);
    await expect(page.getByRole('region', { name: FILING.checks })).toContainText(FILING.lawyerRequired);
    await page.getByLabel(FILING.signingSecret).fill(secrets().seedPassword);
    await page.getByLabel(FILING.eServiceDeclaration).check();
    await expect(page.getByRole('button', { name: FILING.signAndFile })).toBeDisabled();
  });

  test('the cashier sees the incoming payment and its match with the claims', async ({ page, context }) => {
    test.skip(test.info().project.name !== 'desktop', 'one cashier run per suite (code issuance cap)');
    await useOwnAddress(context);
    await passGateUi(page, '/login');
    await loginUi(page, account('clerk.cashier'));
    await page.goto('/cashier');
    await expect(page.getByRole('heading', { level: 1 })).toContainText(PAGE_TITLES.cashier);
    const payments = page.getByRole('region', { name: OFFICES.incomingPayments });
    await expect(payments).toContainText(/5[.\u202F\u00A0 ]?570/);
    // The match with the claims, on the row of that payment (independent review IR-21).
    await expect(payments.getByRole('row').filter({ hasText: /5[.\u202F\u00A0 ]?570/ }).first()).toContainText(OFFICES.paymentMatches);
    // And the mark of an amount that rests on an unsettled rule (independent review IR-26).
    await expect(payments).toContainText(FILING.uncertain);
    await expect(page.getByRole('region', { name: OFFICES.deposits })).toBeVisible();
  });

  test('the prosecution finds its referrals by ground, with its two buttons', async ({ page, context }) => {
    test.skip(test.info().project.name !== 'desktop', 'one prosecution run per suite (code issuance cap)');
    await useOwnAddress(context);
    await passGateUi(page, '/login');
    await loginUi(page, account('prosecution'));
    const referrals = page.getByRole('region', { name: OFFICES.referrals });
    await expect(referrals).toBeVisible();
    await expect(referrals.getByRole('heading', { name: OFFICES.communication })).toBeVisible();
    await expect(referrals.getByRole('link', { name: OFFICES.viewCase }).first()).toBeVisible();
    // «الاطلاع على الملف» stands on the referrals still open to the conclusions, which come first.
    const link = referrals.getByRole('link', { name: OFFICES.viewCase }).first();
    await link.click();
    await expect(page.getByRole('heading', { level: 1 })).toContainText(PAGE_TITLES.caseFile);
    await expect(page.getByRole('button', { name: OFFICES.conclusions })).toBeVisible();
  });
});
