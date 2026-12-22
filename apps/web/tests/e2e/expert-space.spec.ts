// Phase 4, lot 4هـ: «فضاء الخبير», in the browser (desktop project). The demo expert («السيد تاء», `expert.accounting`) files
// the minutes of the meeting held yesterday on the file 1231 and deposits his report, with its receipt; summons the parties
// of the file 1230, a date too near being refused; and reads a document of the file 1229 once the rapporteur
// («القاضي ياء ضاد», `judge.rapporteur.fifth`; never the account `judge.rapporteur`) served him his mission there. The file
// page stays closed to him (404). The data are seeded once (seed-expert.ts): the path runs once on a fresh database.
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { DEMO_ACCOUNTS, DEMO_CASES, demoEmail } from '../../src/cli/seed-data/accounts';
import { DEMO_EXPERT_FILES } from '../../src/cli/seed-data/investigations';
import { desktopOnly, expectAccessible, expectNoViolation, loginUi, monitor, passGateUi, secrets, useOwnAddress, type Monitor } from '../helpers/e2e';
import { EXPERT, PAGE_TITLES } from '../helpers/labels';
import { pdfBytes } from '../helpers/samples';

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

/** The mission of the file from «فضاء الخبير»; returns the file's identifier. */
async function openMission(page: Page, file: number): Promise<string> {
  await page.goto('/expert');
  await page.getByRole('link', { name: new RegExp(numberOf(file)) }).click();
  await page.waitForURL(/\/expert\/[0-9a-f-]{36}$/);
  return page.url().split('/').pop() ?? '';
}

/** The day `days` from now, as a date input takes it (Casablanca). */
const dayFromNow = (days: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Casablanca' }).format(new Date(Date.now() + days * 86_400_000));

/** Confirms the open window and waits for the act's answer. */
async function confirm(page: Page, path: string) {
  const answer = page.waitForResponse((r) => r.url().includes(path) && r.request().method() === 'POST');
  await page.getByRole('alertdialog').getByRole('button', { name: EXPERT.ok, exact: true }).click();
  return answer;
}

test.describe('the expert’s space (Phase 4, lot 4هـ)', () => {
  test('the expert minutes, reports, summons and reads what his mission opens', async ({ browser }) => {
    test.setTimeout(420_000);
    const { seedPassword } = secrets();
    const personas: Persona[] = [];
    try {
      const expert = await persona(browser, DEMO_EXPERT_FILES.expert);
      personas.push(expert);
      const { page } = expert;
      await expect(page.getByTestId('expert-missions-box')).toContainText(numberOf(DEMO_EXPERT_FILES.open.file));

      // 1. «فضاء الخبير»: his missions, the notice of art. 120.
      await page.goto('/expert');
      await expect(page.getByRole('heading', { level: 1 })).toContainText(PAGE_TITLES.expert);
      await expect(page.getByTestId('expert-fee-notice')).toContainText(EXPERT.feeNotice);
      for (const spec of Object.values({ a: DEMO_EXPERT_FILES.accepted, b: DEMO_EXPERT_FILES.open, c: DEMO_EXPERT_FILES.met })) {
        await expect(page.getByTestId('expert-mission').filter({ hasText: numberOf(spec.file) })).toBeVisible();
      }
      await expect(page.getByTestId('expert-mission').filter({ hasText: numberOf(1228) })).toBeVisible();
      await expectAccessible(page, '/expert');

      // 2. 1231: the minutes of yesterday's meeting, then the report.
      const metId = await openMission(page, DEMO_EXPERT_FILES.met.file);
      await expect(page.getByTestId('expert-fee-notice')).toContainText(EXPERT.feeNotice);
      await expect(page.getByTestId('mission-state')).toContainText(EXPERT.open);
      await expect(page.getByTestId('expert-session')).toContainText(DEMO_EXPERT_FILES.place);
      await expectAccessible(page, '/expert/:caseId');
      await page.getByRole('link', { name: EXPERT.form, exact: true }).click();
      await expect(page.getByRole('heading', { level: 1 })).toContainText(PAGE_TITLES.expertMinutesForm);
      await expect(page.locator('main')).toContainText(DEMO_EXPERT_FILES.met.plaintiff);
      await expectAccessible(page, 'the model of the minutes');
      await page.goBack();
      await page.getByRole('button', { name: EXPERT.minutes, exact: true }).click();
      const dialog = page.getByRole('alertdialog');
      await dialog.getByLabel(EXPERT.minutesFile).setInputFiles({ name: 'minutes.pdf', mimeType: 'application/pdf', buffer: Buffer.from(pdfBytes('minutes')) });
      for (const box of await dialog.getByRole('checkbox', { name: EXPERT.minutesPresent }).all()) await box.check();
      await dialog.getByLabel(EXPERT.notReconciled, { exact: true }).check();
      await dialog.getByLabel(EXPERT.secret).fill(seedPassword);
      expect((await confirm(page, '/uploads/case.expert.attendance-minutes')).status()).toBe(200);
      await expect(page.getByRole('alertdialog')).toHaveCount(0, { timeout: 30_000 });

      const editor = page.getByTestId('report-editor');
      await editor.getByRole('button', { name: EXPERT.start, exact: true }).click();
      await editor.getByLabel(EXPERT.text, { exact: true }).fill(EXPERT.reportText);
      await editor.getByRole('button', { name: EXPERT.saveText, exact: true }).click();
      await expect(editor.getByTestId('report-state')).toContainText('1');
      await editor.getByLabel(EXPERT.annexFile).setInputFiles({ name: 'annex.pdf', mimeType: 'application/pdf', buffer: Buffer.from(pdfBytes('annex')) });
      await editor.getByLabel(EXPERT.annexTitle).fill(EXPERT.annexTitleText);
      await editor.getByRole('button', { name: EXPERT.addAnnex, exact: true }).click();
      await expect(editor).toContainText(EXPERT.annexTitleText);
      await editor.getByRole('button', { name: EXPERT.deposit, exact: true }).click();
      await page.getByRole('alertdialog').getByLabel(EXPERT.secret).fill(seedPassword);
      expect((await confirm(page, '/actions/case.expert.deposit-report')).status()).toBe(200);
      const receipt = page.getByTestId('report-receipt');
      await expect(receipt).toContainText(EXPERT.receipt);
      await expect(receipt.getByTestId('receipt-text-sha')).toContainText(/[0-9a-f]{64}/);
      await expectAccessible(page, 'the receipt of the report');
      await page.goto(`/expert/${metId}`);
      await expect(page.getByTestId('mission-state')).toContainText(EXPERT.reported);
      await expect(page.getByTestId('expert-report')).toContainText(EXPERT.reportText);

      // 3. 1230: a date too near is refused, a later one is accepted.
      await openMission(page, DEMO_EXPERT_FILES.open.file);
      await page.getByRole('button', { name: EXPERT.summon, exact: true }).click();
      await dialog.getByLabel(EXPERT.date).fill(dayFromNow(2));
      await dialog.getByLabel(EXPERT.time).fill('10:00');
      await dialog.getByLabel(EXPERT.place, { exact: true }).fill(EXPERT.placeText);
      await dialog.getByLabel(EXPERT.secret).fill(seedPassword);
      expect((await confirm(page, '/actions/case.expert.summon-parties')).status()).toBe(409);
      await expect(dialog).toContainText(EXPERT.tooShort);
      await dialog.getByLabel(EXPERT.date).fill(dayFromNow(30));
      await dialog.getByLabel(EXPERT.secret).fill(seedPassword);
      expect((await confirm(page, '/actions/case.expert.summon-parties')).status()).toBe(200);
      await expect(page.getByTestId('expert-session')).toContainText(EXPERT.placeText);
      // The refusal answered 409, which the browser logs as an error: the monitor is read before it only.

      // 4. 1229: the rapporteur reads the report of 1231 in the register, then serves the mission of 1229.
      const rapporteur = await persona(browser, DEMO_EXPERT_FILES.rapporteur);
      personas.push(rapporteur);
      const court = rapporteur.page;
      await court.goto(`/cases/${metId}`);
      await expect(court.locator('main')).toContainText(EXPERT.inPreparation);
      const register = court.getByTestId('investigation-register');
      await expect(register).toContainText(EXPERT.register);
      await expect(register.getByTestId('expert-report')).toContainText(EXPERT.reportText);
      await expectAccessible(court, 'the register after the report');
      await court.goto('/cases');
      await court.locator('a', { hasText: numberOf(DEMO_EXPERT_FILES.accepted.file) }).first().click();
      await court.waitForURL(/\/cases\/[0-9a-f-]{36}$/);
      await court.getByRole('button', { name: EXPERT.transmit, exact: true }).click();
      const transmit = court.getByRole('alertdialog');
      await expect(transmit.getByRole('checkbox', { checked: true })).toHaveCount(0);
      await transmit.getByRole('checkbox').first().check();
      await transmit.getByLabel(EXPERT.days).fill('45');
      await transmit.getByLabel(EXPERT.secret).fill(seedPassword);
      await expectAccessible(court, 'the window «تبليغ المأمورية»');
      expect((await confirm(court, '/actions/case.expert.transmit-mission')).status()).toBe(200);
      await expect(court.getByTestId('investigation-mission')).toContainText(EXPERT.served);
      await expectNoViolation(court, rapporteur.mon, 'the register after the mission');

      // 5. The expert reads a document of his mission; the case page stays closed to him.
      const acceptedId = await openMission(page, DEMO_EXPERT_FILES.accepted.file);
      await expect(page.getByTestId('mission-points')).toContainText(DEMO_EXPERT_FILES.points[0]);
      const link = page.getByTestId('mission-documents').getByRole('link', { name: EXPERT.download }).first();
      const href = await link.getAttribute('href');
      expect(href).toContain(`/api/v1/expert/missions/${acceptedId}/documents/`);
      expect((await expert.context.request.get(href ?? '')).status()).toBe(200);
      const closed = await page.goto(`/cases/${acceptedId}`);
      expect(closed?.status()).toBe(404);
    } finally {
      for (const p of personas) await p.context.close();
    }
  });
});
