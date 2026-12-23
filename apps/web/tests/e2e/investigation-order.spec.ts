// Phase 4, lot 4د: the measures of investigation, in the browser (desktop project). The rapporteur of the file 1227
// («القاضي ياء ضاد», `judge.rapporteur.fifth`; never the account `judge.rapporteur`) orders an expertise, signed: the roll of
// experts is simulated, the entries without an account are shown and cannot be chosen, the numbered technical points and the sum
// are written, and the measure appears in «سجل إجراءات التحقيق» with its expert and its sum. The plaintiff's counsel
// («الأستاذة ظاء لام», `lawyer.opposing`) of the file 1228, whose expertise was ordered and whose sum is charged on her party,
// deposits it at the simulated gateway: a failed payment records nothing, a successful one gives the reference of the operation.
// The data are seeded once (seed-cases.ts, seed-investigations.ts): the path runs once on a fresh database.
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { DEMO_ACCOUNTS, DEMO_CASES, demoEmail } from '../../src/cli/seed-data/accounts';
import { DEMO_INVESTIGATION } from '../../src/cli/seed-data/investigations';
import { desktopOnly, expectAccessible, expectNoViolation, loginUi, monitor, openFromCases, passGateUi, secrets, useOwnAddress, type Monitor } from '../helpers/e2e';
import { INVESTIGATION } from '../helpers/labels';

desktopOnly();

const RAPPORTEUR = 'judge.rapporteur.fifth';
const PLAINTIFF_COUNSEL = 'lawyer.opposing';
const ORDER_FILE = 1227;
const EXPERTISE_FILE = 1228;

const account = (key: string) => {
  const found = DEMO_ACCOUNTS.find((a) => a.email === demoEmail(key));
  if (!found) throw new Error(`no seeded account ${key}`);
  return found;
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

const numberOf = (n: number) => {
  const demo = DEMO_CASES.find((c) => c.court === 'firstInstance' && c.number === n);
  if (!demo) throw new Error(`no seeded file ${String(n)}`);
  return `${String(demo.number)}/${String(demo.code)}/${String(demo.year)}`;
};

/** Opens the file of the number from the list of the persona's files; returns its address. */
async function openFile(page: Page, number: string): Promise<string> {
  await openFromCases(page, number);
  return page.url();
}

test.describe('measures of investigation (Phase 4, lot 4د)', () => {
  test('the rapporteur orders an expertise, and the party charged deposits its sum', async ({ browser }) => {
    test.setTimeout(300_000);
    const { seedPassword } = secrets();
    const personas: Persona[] = [];
    try {
      // 1. «الأمر بإجراء تحقيق» on 1227: an expert of the roll, numbered technical points, a sum.
      const rapporteur = await persona(browser, RAPPORTEUR);
      personas.push(rapporteur);
      const { page } = rapporteur;
      await openFile(page, numberOf(ORDER_FILE));
      const register = page.getByTestId('investigation-register');
      await expect(register).toContainText(INVESTIGATION.register);
      await register.getByRole('button', { name: INVESTIGATION.order, exact: true }).click();
      const dialog = page.getByRole('alertdialog');
      await expect(dialog).toBeVisible();
      await expect(dialog).toContainText(INVESTIGATION.simulated);
      await dialog.getByLabel(INVESTIGATION.kindField).selectOption({ label: INVESTIGATION.kindExpertise });
      // The roll is filtered by specialty: an entry without an account is shown disabled.
      await dialog.getByLabel(INVESTIGATION.specialty).selectOption({ label: INVESTIGATION.specialtyBuilding });
      await expect(dialog).toContainText(INVESTIGATION.noAccount);
      await expect(dialog.getByRole('radio', { disabled: true })).toHaveCount(1);
      await dialog.getByLabel(INVESTIGATION.specialty).selectOption({ index: 0 });
      await expectAccessible(page, 'the window «الأمر بإجراء تحقيق»');
      // Nothing written: said in the window, nothing sent.
      await dialog.getByLabel(INVESTIGATION.secret).fill(seedPassword);
      await dialog.getByRole('button', { name: INVESTIGATION.ok, exact: true }).click();
      await expect(dialog).toContainText(/اكتبوا نقطة واحدة على الأقل|اختاروا الطرف المكلف/);
      await dialog.getByLabel(INVESTIGATION.requestedBy, { exact: true }).selectOption({ index: 1 });
      await dialog.getByLabel(INVESTIGATION.point).fill(INVESTIGATION.point1Text);
      await dialog.getByLabel(INVESTIGATION.expert, { exact: true }).check();
      await dialog.getByLabel(INVESTIGATION.amount).fill('5000');
      // From the table of 2026-12-24.1 on, the order states the days of the deposit (IR-22): the whole of the ceiling here.
      const days = dialog.getByLabel(INVESTIGATION.depositDays);
      if ((await days.count()) > 0) await days.fill('15');
      const ordered = page.waitForResponse((r) => r.url().includes('/actions/case.investigation.order') && r.request().method() === 'POST');
      await dialog.getByRole('button', { name: INVESTIGATION.ok, exact: true }).click();
      expect((await ordered).status()).toBe(200);
      await expect(page.getByRole('alertdialog')).toHaveCount(0, { timeout: 30_000 });
      const measure = page.getByTestId('investigation').first();
      await expect(measure).toContainText(INVESTIGATION.kindExpertise);
      await expect(measure).toContainText(INVESTIGATION.point1Text);
      await expect(measure).toContainText(INVESTIGATION.expertLine);
      await expect(measure.getByTestId('investigation-sum')).toContainText(INVESTIGATION.sum);
      await expectNoViolation(page, rapporteur.mon, 'the register after the order');

      // 2. «إيداع مبلغ التحقيق» on 1228 by the counsel of the plaintiff: a failed payment records nothing; a successful one, the reference.
      const counsel = await persona(browser, PLAINTIFF_COUNSEL);
      personas.push(counsel);
      await openFile(counsel.page, numberOf(EXPERTISE_FILE));
      const panel = counsel.page.getByTestId('investigation-deposit');
      await expect(panel).toContainText(INVESTIGATION.depositTitle);
      await expect(panel).toContainText(INVESTIGATION.sum1228);
      await expect(counsel.page.getByTestId('investigation-register')).toContainText(INVESTIGATION.expertLine);
      await expectAccessible(counsel.page, 'the deposit panel');
      await panel.getByRole('button', { name: INVESTIGATION.depositFail, exact: true }).click();
      await expect(panel).toContainText(INVESTIGATION.paymentFailed);
      await expect(counsel.page.getByTestId('investigation-operation')).toHaveCount(0);
      await panel.getByRole('button', { name: INVESTIGATION.depositSucceed, exact: true }).click();
      await expect(panel.getByTestId('investigation-receipt')).toContainText(INVESTIGATION.receipt);
      await panel.getByRole('button', { name: /سجل إجراءات التحقيق/ }).click();
      await expect(counsel.page.getByTestId('investigation-operation')).toBeVisible();
      await expect(counsel.page.getByTestId('investigation-deposit')).toHaveCount(0);
      expect(DEMO_INVESTIGATION.depositCents).toBe(800_000);
      // The failed payment answered 402, which the browser logs as an error: the monitor of this page is not read after it.
      await expectAccessible(counsel.page, 'the register after the deposit');
    } finally {
      for (const p of personas) await p.context.close();
    }
  });
});
