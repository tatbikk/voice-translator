// Phase 4, lot 4و: the incidents of an expertise, in the browser (desktop project). On the file 1232 the plaintiff's counsel
// challenges the expert, whose mission closes; the rapporteur («القاضي ياء ضاد», `judge.rapporteur.fifth`) enters the ruling
// that upholds it and replaces him. On 1234 the report is returned and completed; on 1235 the fees are authorized, then paid
// once by the cashier, who records the sum of 1236 at the counter. Before them the expert asks for more time on 1232, and
// after them the fees of 1234 are stated, fixed, objected to and ruled by the president. The data are seeded once (seed-expert.ts): the path runs
// once on a fresh database.
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { DEMO_ACCOUNTS, DEMO_CASES, demoEmail } from '../../src/cli/seed-data/accounts';
import { DEMO_EXPERT_FILES, DEMO_EXPERT_ROLL, DEMO_INCIDENT_FILES } from '../../src/cli/seed-data/investigations';
import { desktopOnly, expectAccessible, expectNoViolation, loginUi, monitor, passGateUi, secrets, useOwnAddress, type Monitor } from '../helpers/e2e';
import { INCIDENTS } from '../helpers/labels';

desktopOnly();

const account = (key: string) => {
  const found = DEMO_ACCOUNTS.find((a) => a.email === demoEmail(key));
  if (!found) throw new Error(`no seeded account ${key}`);
  return found;
};

const numberOf = (n: number) => {
  const demo = DEMO_CASES.find((c) => c.court === 'firstInstance' && c.number === n);
  if (!demo) throw new Error(`no seeded file ${String(n)}`);
  return `${String(demo.number)}/${String(demo.code)}/${String(demo.year)}`;
};

interface Persona {
  readonly page: Page;
  readonly mon: Monitor;
  readonly context: BrowserContext;
}

async function persona(browser: Browser, key: string): Promise<Persona> {
  const context = await browser.newContext();
  await useOwnAddress(context);
  const page = await context.newPage();
  page.setDefaultTimeout(45_000);
  const mon = await monitor(context, page);
  await passGateUi(page, '/login');
  await loginUi(page, account(key));
  return { page, mon, context };
}

/** The file from «لائحة الملفات», whatever page of it holds it; returns its identifier. */
async function openCase(page: Page, file: number): Promise<string> {
  for (let n = 1; n <= 10; n += 1) {
    await page.goto(`/cases?page=${String(n)}`);
    const link = page.locator('main a', { hasText: numberOf(file) });
    if ((await link.count()) === 0) continue;
    await link.first().click();
    await page.waitForURL(/\/cases\/[0-9a-f-]{36}$/);
    return page.url().split('/').pop() ?? '';
  }
  throw new Error(`file ${String(file)} is not listed`);
}

async function openMission(page: Page, file: number): Promise<void> {
  await page.goto('/expert');
  await page.getByRole('link', { name: new RegExp(numberOf(file)) }).click();
  await page.waitForURL(/\/expert\/[0-9a-f-]{36}$/);
}

/** Confirms the open window, the secret typed, and waits for the act to be taken. */
async function sign(page: Page, code: string): Promise<void> {
  const dialog = page.getByRole('alertdialog');
  await dialog.getByLabel(INCIDENTS.secret).fill(secrets().seedPassword);
  const answer = page.waitForResponse((r) => r.url().includes(`/actions/${code}`) && r.request().method() === 'POST');
  await dialog.getByRole('button', { name: INCIDENTS.ok, exact: true }).click();
  expect((await answer).status(), code).toBe(200);
  await expect(dialog).toHaveCount(0, { timeout: 30_000 });
}

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Casablanca' }).format(new Date());

test.describe('the incidents of an expertise (Phase 4, lot 4و)', () => {
  // One login per account for the three paths: codes are capped per account and quarter of an hour (contract §4.5), and the
  // rapporteur and the expert of the demo files are also those of the other specs of the phase.
  const personas = new Map<string, Persona>();
  const as = async (browser: Browser, key: string): Promise<Persona> => {
    const found = personas.get(key) ?? (await persona(browser, key));
    personas.set(key, found);
    return found;
  };
  test.afterAll(async () => {
    for (const p of personas.values()) await p.context.close();
    personas.clear();
  });

  test('the time and the fees the expert asks for, decided by the rapporteur before any challenge', async ({ browser }) => {
    test.setTimeout(240_000);
    const expert = await as(browser, DEMO_EXPERT_FILES.expert);
    const rapporteur = await as(browser, DEMO_EXPERT_FILES.rapporteur);
    await openMission(expert.page, DEMO_INCIDENT_FILES.served.file);
    await expect(expert.page.getByTestId('case.expert.recuse')).toBeVisible();
    await expert.page.getByTestId('case.expert.request-extension').click();
    const ask = expert.page.getByRole('alertdialog');
    await ask.locator('input[type="number"]').fill('15');
    await ask.locator('textarea').fill(INCIDENTS.statement);
    await expectAccessible(expert.page, 'the window of the extension');
    await sign(expert.page, 'case.expert.request-extension');
    await expect(expert.page.getByTestId('mission-extension')).toBeVisible();

    await openCase(rapporteur.page, DEMO_INCIDENT_FILES.served.file);
    await expect(rapporteur.page.getByTestId('case.expert.refuse-extension')).toBeVisible();
    await rapporteur.page.getByTestId('case.expert.extend-deadline').click();
    const extend = rapporteur.page.getByRole('alertdialog');
    await extend.locator('input[type="number"]').fill('75');
    await extend.locator('textarea').fill(INCIDENTS.statement);
    await sign(rapporteur.page, 'case.expert.extend-deadline');
    await expect(rapporteur.page.getByTestId('case.expert.refuse-extension')).toHaveCount(0);
    await expectNoViolation(expert.page, expert.mon, 'the expert');
    await expectNoViolation(rapporteur.page, rapporteur.mon, 'the rapporteur');
  });

  test('challenge, suspension, ruling and replacement; return and supplement; leave, payment and record', async ({ browser }) => {
    test.setTimeout(420_000);
    const open = (key: string) => as(browser, key);
    // 1. The counsel of the plaintiff challenges the expert of 1232.
    const counsel = await open(DEMO_EXPERT_FILES.depositor);
    const fileId = await openCase(counsel.page, DEMO_INCIDENT_FILES.served.file);
    await counsel.page.getByTestId('case.expert.challenge').click();
    const dialog = counsel.page.getByRole('alertdialog');
    await expect(dialog.getByRole('checkbox', { checked: true })).toHaveCount(0);
    await dialog.getByRole('combobox').selectOption({ index: 1 });
    await dialog.getByLabel(INCIDENTS.ground, { exact: true }).check();
    await dialog.getByLabel(INCIDENTS.reasonField, { exact: true }).fill(INCIDENTS.statement);
    await expectAccessible(counsel.page, 'the window of the challenge');
    await sign(counsel.page, 'case.expert.challenge');
    await expect(counsel.page.getByTestId('challenge')).toContainText(INCIDENTS.pending);
    await expect(counsel.page.getByTestId('case.expert.challenge')).toHaveCount(0);
    await expectNoViolation(counsel.page, counsel.mon, 'the challenge');

    // 2. The expert: the mission is suspended, no question nor document shown.
    const expert = await open(DEMO_EXPERT_FILES.expert);
    await openMission(expert.page, DEMO_INCIDENT_FILES.served.file);
    await expect(expert.page.getByTestId('mission-state')).toContainText(INCIDENTS.suspended);
    await expect(expert.page.getByTestId('mission-suspended')).toBeVisible();
    await expect(expert.page.getByTestId('mission-points')).toHaveCount(0);
    await expect(expert.page.getByTestId('mission-documents')).toHaveCount(0);
    await expectAccessible(expert.page, 'the suspended mission');

    // 3. The rapporteur enters the ruling that upholds it, then replaces the expert.
    const rapporteur = await open(DEMO_EXPERT_FILES.rapporteur);
    const court = rapporteur.page;
    await court.goto(`/cases/${fileId}`);
    await court.getByTestId('case.expert.challenge.uphold').click();
    const ruling = court.getByRole('alertdialog');
    await ruling.locator('input[type="date"]').fill(today());
    await ruling.getByLabel(INCIDENTS.operativeField, { exact: true }).fill(INCIDENTS.operative);
    await sign(court, 'case.expert.challenge.uphold');
    await expect(court.getByTestId('challenge')).toContainText(INCIDENTS.upheld);
    await court.getByTestId('case.expert.replace').click();
    const replace = court.getByRole('alertdialog');
    await expect(replace.getByRole('combobox').first()).toHaveValue('');
    await replace.getByRole('combobox').first().selectOption(INCIDENTS.replacementGround);
    await replace.getByRole('combobox').nth(1).selectOption('ACCOUNTING');
    // The expert replaced is not offered again: the two other accounting experts of the roll with an account are (lot 4ل added one).
    await expect(replace.getByRole('radio')).toHaveCount(2);
    await expect(replace.getByRole('radio', { name: DEMO_EXPERT_ROLL[0]!.fullName })).toHaveCount(0);
    await replace.getByRole('radio', { name: DEMO_EXPERT_ROLL[1]!.fullName }).check();
    await replace.getByLabel(INCIDENTS.reasonField, { exact: true }).fill(INCIDENTS.statement);
    await expectAccessible(court, 'the window of the replacement');
    await sign(court, 'case.expert.replace');
    await expect(court.getByTestId('investigation')).toHaveCount(2);
    await expect(court.getByTestId('investigation').first()).toHaveAttribute('data-state', 'ONGOING');
    await expect(court.getByTestId('investigation-replacement')).toBeVisible();
    await expectAccessible(court, 'the register after the replacement');

    // 4. 1234: the report returned, then completed.
    const returnedId = await openCase(court, DEMO_INCIDENT_FILES.reported.file);
    // The report stands and every time of challenge ran out: the fees may be fixed, or the report returned.
    await expect(court.getByTestId('case.expert.fix-fees')).toBeVisible();
    await court.getByTestId('case.expert.return-report').click();
    const back = court.getByRole('alertdialog');
    await back.getByLabel(INCIDENTS.missing, { exact: true }).fill(INCIDENTS.missingText);
    await back.locator('input[type="number"]').fill('20');
    await sign(court, 'case.expert.return-report');
    await expect(court.getByTestId('investigation').first()).toHaveAttribute('data-state', 'RETURNED');
    await openMission(expert.page, DEMO_INCIDENT_FILES.reported.file);
    await expect(expert.page.getByTestId('mission-state')).toContainText(INCIDENTS.returned);
    await expect(expert.page.getByTestId('mission-returned')).toContainText(INCIDENTS.missingText);
    const editor = expert.page.getByTestId('report-editor');
    await editor.getByRole('button', { name: INCIDENTS.start, exact: true }).click();
    await editor.getByLabel(INCIDENTS.text, { exact: true }).fill(INCIDENTS.supplementText);
    await editor.getByRole('button', { name: INCIDENTS.saveText, exact: true }).click();
    await expect(editor.getByTestId('report-state')).toContainText('1');
    await editor.getByRole('button', { name: INCIDENTS.supplement, exact: true }).click();
    await sign(expert.page, 'case.expert.supplement');
    await expect(expert.page.getByTestId('report-receipt')).toBeVisible();
    await court.goto(`/cases/${returnedId}`);
    await expect(court.getByTestId('investigation').first()).toHaveAttribute('data-state', 'REPORTED');

    // 5. 1235: the leave of the rapporteur, then the payment of the cashier, once.
    const orderedId = await openCase(court, DEMO_INCIDENT_FILES.ordered.file);
    await court.getByTestId('case.expert.authorize-payment').click();
    await sign(court, 'case.expert.authorize-payment');
    await expect(court.getByTestId('investigation-fees')).toContainText(INCIDENTS.authorized);
    const cashier = await open(DEMO_INCIDENT_FILES.cashier);
    await expect(cashier.page.locator('main')).toContainText(numberOf(DEMO_INCIDENT_FILES.ordered.file));
    await cashier.page.goto(`/cases/${orderedId}`);
    await cashier.page.getByTestId('case.expert.pay-fees').click();
    await sign(cashier.page, 'case.expert.pay-fees');
    await expect(cashier.page.getByTestId('fees-paid')).toContainText(INCIDENTS.paid);
    await expect(cashier.page.getByTestId('case.expert.pay-fees')).toHaveCount(0);
    await expectAccessible(cashier.page, 'the fees paid');

    // 6. 1236: the sum paid at the counter, recorded by the cashier from the list of files.
    await openCase(cashier.page, DEMO_INCIDENT_FILES.unpaid.file);
    await cashier.page.getByTestId('case.investigation.record-deposit').click();
    const record = cashier.page.getByRole('alertdialog');
    await record.getByRole('combobox').selectOption({ index: 1 });
    await record.locator('input[type="text"]').fill(INCIDENTS.reference);
    await record.locator('input[type="date"]').fill(today());
    await expectAccessible(cashier.page, 'the window of the record');
    await sign(cashier.page, 'case.investigation.record-deposit');
    await expect(cashier.page.getByTestId('investigation-deposit-state').first()).toContainText(INCIDENTS.deposited);
    await expectNoViolation(cashier.page, cashier.mon, 'the cashier');

    // 7. The expert reads his fees, and no place records a payment.
    await openMission(expert.page, DEMO_INCIDENT_FILES.ordered.file);
    await expect(expert.page.getByTestId('expert-fee-notice')).toBeVisible();
    await expect(expert.page.getByTestId('mission-fees')).toBeVisible();
    await expectAccessible(expert.page, 'the fees of the expert');
    await expectNoViolation(court, rapporteur.mon, 'the rapporteur');
  });

  test('the fees of a report stated, fixed, objected to by a party and by the expert, and ruled by the president', async ({ browser }) => {
    test.setTimeout(300_000);
    const expert = await as(browser, DEMO_EXPERT_FILES.expert);
    const rapporteur = await as(browser, DEMO_EXPERT_FILES.rapporteur);
    const counsel = await as(browser, DEMO_EXPERT_FILES.depositor);
    const president = await as(browser, 'president.first-instance');
    const file = DEMO_INCIDENT_FILES.reported.file;
    await openMission(expert.page, file);
    await expert.page.getByTestId('case.expert.fee-statement').click();
    const statement = expert.page.getByRole('alertdialog');
    await statement.locator('input[inputmode="decimal"]').fill('6500');
    await statement.locator('textarea').fill(INCIDENTS.statement);
    await sign(expert.page, 'case.expert.fee-statement');

    const fileId = await openCase(rapporteur.page, file);
    await rapporteur.page.getByTestId('case.expert.fix-fees').click();
    const fix = rapporteur.page.getByRole('alertdialog');
    await fix.locator('input[inputmode="decimal"]').fill('5000');
    await fix.locator('textarea').fill(INCIDENTS.statement);
    await expectAccessible(rapporteur.page, 'the window of the fees');
    await sign(rapporteur.page, 'case.expert.fix-fees');
    // The times to object run: no leave to pay yet.
    await expect(rapporteur.page.getByTestId('investigation-fees')).toBeVisible();
    await expect(rapporteur.page.getByTestId('case.expert.authorize-payment')).toHaveCount(0);

    await counsel.page.goto(`/cases/${fileId}`);
    await counsel.page.getByTestId('case.expert.object-fees').click();
    const objection = counsel.page.getByRole('alertdialog');
    await objection.getByRole('combobox').selectOption({ index: 1 });
    await objection.locator('textarea').fill(INCIDENTS.statement);
    await sign(counsel.page, 'case.expert.object-fees');
    await expect(counsel.page.getByTestId('case.expert.object-fees')).toHaveCount(0);

    await openMission(expert.page, file);
    await expert.page.getByTestId('case.expert.object-own-fees').click();
    await expert.page.getByRole('alertdialog').locator('textarea').fill(INCIDENTS.statement);
    await sign(expert.page, 'case.expert.object-own-fees');

    await president.page.goto(`/cases/${fileId}`);
    await president.page.getByTestId('case.expert.rule-fee-objection').click();
    const ruling = president.page.getByRole('alertdialog');
    await ruling.locator('input[inputmode="decimal"]').fill('5500');
    await ruling.locator('textarea').fill(INCIDENTS.statement);
    await sign(president.page, 'case.expert.rule-fee-objection');
    await expect(president.page.getByTestId('investigation-fees')).toBeVisible();
    await expectAccessible(president.page, 'the fees ruled by the president');
    for (const p of [expert, rapporteur, counsel, president]) await expectNoViolation(p.page, p.mon, 'the fees');
  });
});
