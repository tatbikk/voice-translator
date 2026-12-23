// Phase 4, lot 4ي: the lawyer's accounts and the change of address, in the browser. A lawyer of the demo professional company
// («الأستاذ خاء راء», `lawyer.partner`) delegates its assistant (`lawyer.assistant.second`) after a re-authentication; the
// assistant opens file 1248, finds no act, prepares a brief and cannot file it; the lawyer files it, notifies his client's new
// address in 1248 and reads it in 1249, elects a place of correspondence there, and ends the delegation, after which the file
// does not exist for the assistant. Each project writes its own address, and a delegation left by a run is ended first, so the
// second project runs the same path. These accounts are the spec's own (PATH_ACCOUNTS), signed in once each.
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { DEMO_ACCOUNTS, DEMO_CASES, demoEmail } from '../../src/cli/seed-data/accounts';
import { DEMO_OFFICE_FILES as F } from '../../src/cli/seed-data/lawyer-office';
import { expectAccessible, expectNoViolation, loginUi, monitor, openFromCases, passGateUi, reauthUi, secrets, useOwnAddress, type Monitor } from '../helpers/e2e';
import { BRIEFS, EXCHANGE, OFFICE as L } from '../helpers/labels';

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

const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true }).click();
const confirmIn = async (page: Page) => {
  await page.getByRole('alertdialog').getByRole('button', { name: EXCHANGE.ok, exact: true }).click();
};

test.describe('the lawyer, his office and his assistant (Phase 4, lot 4ي)', () => {
  test('delegation, a brief prepared and filed, the new address in both files, the delegation ended', async ({ browser }, testInfo) => {
    test.setTimeout(600_000);
    const { seedPassword } = secrets();
    const stamp = testInfo.project.name === 'desktop' ? 1 : 2;
    const partner = await persona(browser, F.partner);
    const assistant = await persona(browser, F.assistant);
    try {
      const page = partner.page;
      await openFromCases(page, numberOf(F.files[0]));
      const first = page.url();
      await openFromCases(page, numberOf(F.files[1]));
      const second = page.url();

      // The delegation, after a re-authentication.
      await reauthUi(page);
      await page.goto('/office');
      await expect(page.getByRole('heading', { name: L.company, exact: true })).toBeVisible();
      const card = page.getByTestId('office-assistant');
      const delegate = card.getByRole('button', { name: L.delegate, exact: true });
      const end = card.getByRole('button', { name: L.end, exact: true });
      await expect(delegate.or(end)).toBeVisible();
      if ((await end.count()) > 0) {
        await end.click();
        await confirmIn(page);
      }
      await delegate.click();
      await expectAccessible(page, 'the window of the delegation');
      await confirmIn(page);
      await expect(end).toBeVisible();
      await expectAccessible(page, 'the office of the lawyer');

      // The assistant reads the file, holds no act, prepares a brief and cannot file it.
      const aide = assistant.page;
      await aide.goto('/office');
      await expect(aide.getByTestId('office-lawyer')).toHaveCount(1);
      await aide.goto(first);
      await expect(aide.getByRole('complementary')).toContainText(L.noActs);
      await expect(aide.getByTestId(L.changeAddress)).toHaveCount(0);
      await aide.getByRole('complementary').getByRole('link', { name: L.prepareBrief, exact: true }).click();
      await aide.waitForURL(/\/briefs\/new$/);
      const start = aide.getByRole('button', { name: BRIEFS.startDraft, exact: true });
      const save = aide.getByRole('button', { name: BRIEFS.saveText, exact: true });
      await expect(start.or(save)).toBeVisible();
      if ((await start.count()) > 0) await start.click();
      await aide.getByLabel(BRIEFS.text, { exact: true }).fill(L.briefText);
      await save.click();
      await expect(aide.getByRole('status').filter({ hasText: /الفقرات المرقمة/ })).toBeVisible();
      await expect(aide.getByRole('main')).toContainText(L.preparingNote);
      await expect(aide.getByRole('button', { name: BRIEFS.submit, exact: true })).toHaveCount(0);
      await expectAccessible(aide, 'the brief the assistant prepares');

      // The lawyer finds it, marked, and files it.
      await page.goto(`${first}/briefs/new`);
      await expect(page.getByTestId('brief-prepared')).toHaveText(L.prepared);
      await page.getByRole('button', { name: BRIEFS.submit, exact: true }).click();
      const dialog = page.getByRole('alertdialog');
      await dialog.getByLabel(EXCHANGE.secret).fill(seedPassword);
      await confirmIn(page);
      await expect(page.getByRole('heading', { name: BRIEFS.receipt })).toBeVisible({ timeout: 30_000 });
      await expectNoViolation(aide, assistant.mon, F.assistant);

      // The new address of the client, in both files at once.
      const address = `الدار البيضاء، شارع التجربة، رقم ${String(stamp)}`;
      await page.goto(first);
      const change = page.getByTestId(L.changeAddress);
      const fill = async () => {
        await change.click();
        await expect(page.getByTestId('address-reach')).toContainText(numberOf(F.files[0]));
        await expect(page.getByTestId('address-reach')).toContainText(numberOf(F.files[1]));
        await dialog.getByRole('radio', { name: L.place, exact: true }).check();
        await dialog.getByRole('radio', { name: L.seat, exact: true }).check();
        await dialog.getByLabel(L.address, { exact: true }).fill(address);
        await dialog.getByLabel(L.city, { exact: true }).selectOption({ label: L.casablanca });
        // Two files move with it: the signing secret is asked (F4-28).
        await dialog.getByLabel(EXCHANGE.secret).fill(seedPassword);
      };
      await fill();
      await expectAccessible(page, 'the window of the change of address');
      await confirmIn(page);
      await expect(page.getByTestId('address-done')).toContainText('2');
      await page.goto(second);
      await tab(page, L.partiesTab);
      await expect(page.getByRole('main')).toContainText(address);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'no horizontal scroll').toBe(true);

      // The same address again is refused, and nothing is written.
      await page.goto(first);
      await fill();
      await confirmIn(page);
      await expect(dialog).toContainText(L.noChange);
      await dialog.getByRole('button', { name: BRIEFS.cancel, exact: true }).click();
      expect(partner.mon.errors.every((e) => e.includes('409'))).toBe(true);
      partner.mon.errors.splice(0);

      // The place of correspondence, in this file alone.
      const elected = `الدار البيضاء، مكتب زميل، رقم ${String(stamp)}`;
      await page.getByTestId(L.elect).click();
      await dialog.getByLabel(L.elected, { exact: true }).fill(elected);
      await dialog.getByLabel(L.city, { exact: true }).selectOption({ label: L.casablanca });
      await confirmIn(page);
      await expect(page.getByTestId('address-done')).toBeVisible();
      await page.goto(first);
      await tab(page, L.partiesTab);
      await expect(page.getByRole('main')).toContainText(elected);

      // Ended: the file does not exist for the assistant.
      await page.goto('/office');
      await end.click();
      await confirmIn(page);
      await expect(delegate).toBeVisible();
      const closed = await aide.goto(first);
      expect(closed?.status()).toBe(404);
      await expectNoViolation(page, partner.mon, F.partner);
    } finally {
      await partner.context.close();
      await assistant.context.close();
    }
  });
});
