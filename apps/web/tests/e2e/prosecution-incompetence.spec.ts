// Phase 4, lot 4ز: the file presented to the prosecution and the plea of incompetence, in the browser. On 1237 the
// rapporteur («القاضية ذال كاف», `judge.rapporteur.sixth`) presents the file, the prosecutor (`prosecution.second`) records
// her receipt and asks for time, the rapporteur fixes it and she files her conclusions. On 1239 the rapporteur confirms the
// plea on the defendant's brief, the plaintiff's counsel sees no track of it, and the rapporteur enters the judgment. The data
// are seeded once (seed-prosecution.ts): the acting paths run once, on the desktop project; the phone project reads 1240,
// which no path moves, so that neither consumes the other's files.
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { DEMO_ACCOUNTS, DEMO_CASES, demoEmail } from '../../src/cli/seed-data/accounts';
import { DEMO_PROSECUTION_FILES as F } from '../../src/cli/seed-data/prosecution';
import { expectAccessible, expectNoViolation, loginUi, monitor, passGateUi, secrets, useOwnAddress, type Monitor } from '../helpers/e2e';
import { PROSECUTION } from '../helpers/labels';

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

/** Confirms the open window, the secret typed when it asks one, and waits for the act to be taken. */
async function confirm(page: Page, code: string, path = `/actions/${code}`): Promise<void> {
  const dialog = page.getByRole('alertdialog');
  const secret = dialog.getByLabel(PROSECUTION.secret);
  if ((await secret.count()) > 0) await secret.fill(secrets().seedPassword);
  const answer = page.waitForResponse((r) => r.url().includes(path) && r.request().method() === 'POST');
  await dialog.getByRole('button', { name: PROSECUTION.ok, exact: true }).click();
  expect((await answer).status(), code).toBe(200);
  await expect(dialog).toHaveCount(0, { timeout: 30_000 });
}

const PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [] /Count 0 >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n');

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Casablanca' }).format(new Date());

test.describe('the file presented to the prosecution and the plea of incompetence (Phase 4, lot 4ز)', () => {
  // One login per account for the paths of a project: codes are capped per account and quarter of an hour (contract §4.5).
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

  test('presented, received, time asked and fixed, conclusions filed', async ({ browser }) => {
    test.skip(test.info().project.name !== 'desktop', 'desktop project only');
    test.setTimeout(300_000);
    const rapporteur = await as(browser, F.rapporteur);
    const court = rapporteur.page;
    const fileId = await openCase(court, F.referred);
    const panel = court.getByTestId('presentation-panel');
    await court.getByTestId('case.prosecution.present').click();
    await confirm(court, 'case.prosecution.present');
    await expect(panel).toContainText(PROSECUTION.awaitingReceipt);

    const prosecutor = await as(browser, F.prosecutor);
    const bench = prosecutor.page;
    // Her referrals say where each presentation stands.
    await bench.goto('/dashboard');
    await expect(bench.getByTestId('referral-presentation').filter({ hasText: PROSECUTION.dashboard }).first()).toBeVisible();
    await bench.goto(`/cases/${fileId}`);
    await bench.getByTestId('case.prosecution.receive').click();
    await expect(bench.getByRole('alertdialog').locator('input[type="password"]')).toHaveCount(0);
    await confirm(bench, 'case.prosecution.receive');
    await bench.getByTestId('case.prosecution.request-time').click();
    const ask = bench.getByRole('alertdialog');
    await expect(ask.locator('input[type="password"]')).toHaveCount(0);
    await ask.locator('input[type="number"]').fill('12');
    await expectAccessible(bench, 'the window of the time asked');
    await confirm(bench, 'case.prosecution.request-time');

    await court.reload();
    await court.getByTestId('case.prosecution.grant-time').click();
    await court.getByRole('alertdialog').locator('input[type="number"]').fill('12');
    await expectAccessible(court, 'the window of the time fixed');
    await confirm(court, 'case.prosecution.grant-time');

    await bench.reload();
    await bench.getByRole('button', { name: PROSECUTION.conclusionsAct, exact: true }).click();
    const upload = bench.getByRole('alertdialog');
    await expect(upload).toContainText(PROSECUTION.uploadNotice);
    await upload.locator('input[type="file"]').setInputFiles({ name: 'conclusions.pdf', mimeType: 'application/pdf', buffer: PDF });
    await confirm(bench, 'case.prosecution.conclusions', '/uploads/case.prosecution.conclusions');

    await court.reload();
    await expect(panel.getByTestId('conclusions')).toHaveCount(1);
    await expect(panel.getByTestId('conclusions')).not.toContainText(PROSECUTION.late);
    await expectAccessible(court, 'the presentation concluded');
    await expectNoViolation(court, rapporteur.mon, 'the rapporteur');
    await expectNoViolation(bench, prosecutor.mon, 'the prosecutor');
  });

  test('the plea confirmed on its brief, unknown to the opponent, then judged', async ({ browser }) => {
    test.skip(test.info().project.name !== 'desktop', 'desktop project only');
    test.setTimeout(300_000);
    const rapporteur = await as(browser, F.rapporteur);
    const court = rapporteur.page;
    const fileId = await openCase(court, F.pleaded.file);
    const panel = court.getByTestId('incompetence-panel');
    await court.getByTestId('case.incompetence.confirm').click();
    const choose = court.getByRole('alertdialog');
    await expect(choose.getByRole('radio', { checked: true })).toHaveCount(0);
    await choose.getByRole('radio', { name: PROSECUTION.brief }).check();
    // An electronic brief: no stamp asked, its filing day said.
    await expect(choose.locator('input[type="date"]')).toHaveCount(0);
    await expectAccessible(court, 'the window of the plea');
    await confirm(court, 'case.incompetence.confirm');
    await expect(panel).toContainText(PROSECUTION.provisional);
    await expect(panel).toContainText(PROSECUTION.awaitingJudgment);
    await expect(court.getByTestId('case.incompetence.confirm')).toHaveCount(0);

    const counsel = await as(browser, F.plaintiffCounsel);
    await counsel.page.goto(`/cases/${fileId}`);
    await expect(counsel.page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(counsel.page.getByTestId('incompetence-panel')).toHaveCount(0);
    await expect(counsel.page.getByTestId('presentation-panel')).toHaveCount(0);

    await court.getByTestId('case.incompetence.record-judgment').click();
    const judgment = court.getByRole('alertdialog');
    await expect(judgment.getByRole('radio', { checked: true })).toHaveCount(0);
    await judgment.locator('input[type="date"]').fill(today());
    await judgment.getByRole('radio', { name: PROSECUTION.competent, exact: true }).check();
    await judgment.getByLabel(PROSECUTION.operativeField, { exact: true }).fill(PROSECUTION.operative);
    await judgment.getByLabel(PROSECUTION.unservedField, { exact: true }).fill(PROSECUTION.unservedReason);
    await expectAccessible(court, 'the window of the judgment');
    await confirm(court, 'case.incompetence.record-judgment');
    const entered = panel.getByTestId('incompetence-judgment');
    await expect(entered).toContainText(PROSECUTION.entered);
    await expect(entered).toContainText(PROSECUTION.operative);
    await expectAccessible(court, 'the track judged');
    await expectNoViolation(court, rapporteur.mon, 'the rapporteur');
    await expectNoViolation(counsel.page, counsel.mon, 'the plaintiff counsel');
  });

  test('the track and the presentation read on a phone', async ({ browser }) => {
    test.skip(test.info().project.name !== 'phone', 'phone project only');
    test.setTimeout(200_000);
    const rapporteur = await as(browser, F.rapporteur);
    const page = rapporteur.page;
    await openCase(page, F.confirmed.file);
    await expect(page.getByTestId('incompetence-panel')).toContainText(PROSECUTION.awaitingJudgment);
    await expect(page.getByTestId('presentation-panel')).toContainText(PROSECUTION.awaitingReceipt);
    await page.getByTestId('case.incompetence.record-judgment').click();
    await expectAccessible(page, 'the window of the judgment on a phone');
    await page.keyboard.press('Escape');
    await expectAccessible(page, 'the two panels on a phone');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'no sideways scroll').toBe(true);
    await expectNoViolation(page, rapporteur.mon, 'the rapporteur on a phone');
  });
});
