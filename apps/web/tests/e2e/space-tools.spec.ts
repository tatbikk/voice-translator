// Phase 4, lot 4ك: the tools of the spaces, in the browser. The rapporteur of file 1250 («القاضي جيم دال») writes his private
// notes and finds them again, computes a time limit and an interest with their steps, and gives an order from a ready text; the
// notification clerk records its execution. The lawyer of the plaintiff («الأستاذة جيم سين») reads her calendar of time limits
// with its explanation and downloads file 1251; she reads neither the judge's notes nor her opponent's legal aid. The litigant
// («السيدة ياء ألف») reads where her case stands, what a notification means and her legal aid. Each project writes its own texts, so
// the second run follows the same path.
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { DEMO_ACCOUNTS, DEMO_CASES, demoEmail } from '../../src/cli/seed-data/accounts';
import { DEMO_SPACE_TOOLS as F } from '../../src/cli/seed-data/space-tools';
import { expectAccessible, expectNoViolation, loginUi, monitor, openFromCases, passGateUi, secrets, useOwnAddress, type Monitor } from '../helpers/e2e';
import { SPACE_TOOLS as L } from '../helpers/labels';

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

const noSideScroll = async (page: Page) => {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'no horizontal scroll').toBe(true);
};

test.describe('the tools of the spaces (Phase 4, lot 4ك)', () => {
  test('notes, calculator, written order and its execution, calendar, download, the litigant’s texts', async ({ browser }, testInfo) => {
    test.setTimeout(600_000);
    const { seedPassword } = secrets();
    const marker = `تنبيه ${testInfo.project.name === 'desktop' ? 'الأول' : 'الثاني'} ${String(testInfo.retry)}`;
    const note = `ملاحظة خاصة: ${marker}`;
    let file: string;

    const judge = await persona(browser, F.rapporteur);
    try {
      const page = judge.page;
      file = await openFromCases(page, numberOf(F.judged));

      // The private notes, kept and found again.
      const field = page.getByLabel(L.notes, { exact: true });
      await field.fill(note);
      await page.getByTestId('judge-notes').getByRole('button', { name: L.save, exact: true }).click();
      await expect(page.getByTestId('judge-notes')).toContainText(L.notesSaved);
      // The page refreshed itself: a window opened after it still carries the nonce of the page's first load (F8-05).
      await page.waitForLoadState('networkidle');
      await page.getByTestId('case.order.written').click();
      await expect(page.getByRole('alertdialog')).toBeVisible();
      await expectNoViolation(page, judge.mon, 'a window opened after a refresh');
      await page.keyboard.press('Escape');
      await page.reload();
      await expect(field).toHaveValue(note);
      await expectAccessible(page, 'the file of the judge with its tools');

      // The calculator: a limit, then an interest, each with its steps.
      await page.getByRole('link', { name: L.calculator, exact: true }).click();
      await page.waitForURL(/\/calculator$/);
      await page.getByLabel(L.ruleField, { exact: true }).selectOption('APPEARANCE_IN_KINGDOM');
      await page.getByLabel(L.from, { exact: true }).fill('2027-01-04');
      await page.getByRole('button', { name: L.calculate, exact: true }).click();
      const result = page.getByTestId('calculator-result');
      await expect(result.getByTestId('limit-explanation').getByRole('listitem').first()).toBeVisible();
      await expectAccessible(page, 'the calculator');
      await noSideScroll(page);

      await page.goto(`${file}/calculator?tool=interest`);
      await expect(page.getByLabel(L.principal, { exact: true })).toHaveValue('86400');
      await expect(page.getByLabel(L.rate, { exact: true })).not.toHaveValue('');
      await page.getByLabel(L.from, { exact: true }).fill('2026-01-01');
      await page.getByLabel(L.to, { exact: true }).fill('2026-07-01');
      await page.getByRole('button', { name: L.calculate, exact: true }).click();
      await expect(result).toContainText('÷ 365');
      await expect(result).toContainText('181');

      // An order from a ready text, which keeps what the judge typed.
      await page.goto(file);
      await page.getByTestId('case.order.written').click();
      const dialog = page.getByRole('alertdialog');
      await dialog.getByLabel(L.template, { exact: true }).selectOption('NOTIFY_PERSON');
      const text = dialog.getByLabel(L.orderText, { exact: true });
      await expect(text).toHaveValue(new RegExp(numberOf(F.judged)));
      const mine = `${await text.inputValue()}\n${marker}`;
      await text.fill(mine);
      await dialog.getByLabel(L.template, { exact: true }).selectOption('CALL_FILE');
      await dialog.getByRole('button', { name: L.replaceKeep, exact: true }).click();
      await expect(text).toHaveValue(mine);
      await dialog.getByLabel(L.office, { exact: true }).selectOption('CLERK_NOTIFICATION');
      await dialog.getByLabel(L.secret, { exact: true }).fill(seedPassword);
      await expectAccessible(page, 'the window of the order');
      await dialog.getByRole('button', { name: L.confirm, exact: true }).click();
      await expect(page.getByTestId('written-order').filter({ hasText: marker })).toContainText(L.awaited);
      await expectNoViolation(page, judge.mon, F.rapporteur);
    } finally {
      await judge.context.close();
    }

    const clerk = await persona(browser, F.clerk);
    try {
      const page = clerk.page;
      await page.goto(file);
      await expect(page.getByTestId('judge-notes')).toHaveCount(0);
      const order = page.getByTestId('written-order').filter({ hasText: marker });
      await order.getByTestId('case.order.record-execution').click();
      const dialog = page.getByRole('alertdialog');
      await dialog.getByRole('radio', { name: L.executedChoice, exact: true }).check();
      const day = dialog.getByLabel(L.executionDay, { exact: true });
      await day.fill((await day.getAttribute('max')) ?? '');
      await dialog.getByLabel(L.executionNote, { exact: true }).fill('تم التبليغ (بيان مفترض لبيئة العرض).');
      await dialog.getByLabel(L.secret, { exact: true }).fill(seedPassword);
      await dialog.getByRole('button', { name: L.confirm, exact: true }).click();
      await expect(order.getByTestId('written-order-state')).toHaveText(L.executed);
      await expectNoViolation(page, clerk.mon, F.clerk);
    } finally {
      await clerk.context.close();
    }

    let litigantFile: string;
    const litigant = await persona(browser, F.litigant);
    try {
      const page = litigant.page;
      litigantFile = await openFromCases(page, numberOf(F.litigantFile));
      await expect(page.getByTestId('litigant-stage')).toContainText(L.stageNow);
      await expect(page.getByTestId('legal-aid')).toContainText(F.legalAid.reference);
      await expect(page.getByTestId('judge-notes')).toHaveCount(0);
      await expectAccessible(page, 'the file of the litigant');
      await noSideScroll(page);
      await page.goto('/notifications');
      const explanation = page.locator('main details').filter({ hasText: L.noticeExplanation }).first();
      await explanation.getByText(L.noticeExplanation, { exact: true }).click();
      await expect(explanation.locator('p')).toBeVisible();
      await expectNoViolation(page, litigant.mon, F.litigant);
    } finally {
      await litigant.context.close();
    }

    const lawyer = await persona(browser, F.lawyer);
    try {
      const page = lawyer.page;
      await page.goto('/deadlines');
      const limits = page.getByTestId('calendar-limit');
      await expect(limits.filter({ hasText: numberOf(F.judged) })).toHaveCount(1);
      const limit = limits.filter({ hasText: numberOf(F.litigantFile) });
      // Her opponent's time to reply is not hers to read: file 1251 has none of her client's.
      await expect(limit).toHaveCount(0);
      const mine = limits.filter({ hasText: numberOf(F.judged) });
      await mine.getByText(L.explanation, { exact: true }).click();
      await expect(mine.getByTestId('limit-explanation').getByRole('listitem').first()).toBeVisible();
      await expectAccessible(page, 'the calendar of time limits');
      await noSideScroll(page);

      await page.goto(litigantFile);
      await expect(page.getByTestId('judge-notes')).toHaveCount(0);
      await expect(page.getByTestId('legal-aid')).toHaveCount(0);
      await expect(page.getByTestId('litigant-stage')).toHaveCount(0);
      await expect(page.getByRole('main')).not.toContainText(F.legalAid.reference);
      const download = page.waitForEvent('download');
      await page.getByTestId('file-download').getByRole('link', { name: L.download, exact: true }).click();
      expect((await download).suggestedFilename()).toMatch(/\.zip$/);
      await expectNoViolation(page, lawyer.mon, F.lawyer);
    } finally {
      await lawyer.context.close();
    }
  });
});
