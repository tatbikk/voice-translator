// Phase 3, lot 3 acceptance, in the browser (decision 113): station 3 as the
// conception draws it. The president finds the court's new file with the judge
// the rule proposes, presses «تعيين», reads the three lines of the window,
// signs with his secret — a wrong secret is refused and nothing changes — and
// the file leaves the list, its page naming its rapporteur. On the case page he
// changes the rapporteur with a reason; «قواعد التوزيع» then shows the change
// with its reason. The deputy he delegated opens the assignment screen and the
// rule's screen, without the delegations; a lawyer meets a 404. The one
// seeded waiting file is acted on once, on the desktop project; the reading
// checks run on the phone too.
import { expect, test, type Page } from '@playwright/test';
import { DEMO_ACCOUNTS, demoEmail } from '../../src/cli/seed-data/accounts';
import { desktopOnly, expectAccessible, loginUi, passGateUi, secrets, useOwnAddress } from '../helpers/e2e';
import { ASSIGNMENT, PAGE_TITLES } from '../helpers/labels';

const account = (key: string) => {
  const found = DEMO_ACCOUNTS.find((a) => a.email === demoEmail(key));
  if (!found) throw new Error(`no seeded account ${key}`);
  return found;
};

const WAITING = '1201/8201/2026';
const REASON = 'مانع طارئ للقاضي المعين في هذا الملف';

/** An entry of the top bar: on a phone the menu button opens the entries first. */
async function navTo(page: Page, name: string): Promise<void> {
  const link = page.getByRole('navigation', { name: ASSIGNMENT.mainNav }).getByRole('link', { name, exact: true });
  if (!(await link.isVisible())) await page.getByRole('button', { name: ASSIGNMENT.menu, exact: true }).click();
  await link.click();
}

/** Whether the top bar offers the entry, menu opened on a phone. */
async function navOffers(page: Page, name: string): Promise<boolean> {
  const menu = page.getByRole('button', { name: ASSIGNMENT.menu, exact: true });
  if ((await menu.isVisible()) && (await menu.getAttribute('aria-expanded')) !== 'true') await menu.click();
  return (await page.getByRole('navigation', { name: ASSIGNMENT.mainNav }).getByRole('link', { name, exact: true }).count()) > 0;
}

async function signIn(page: Page, key: string): Promise<void> {
  await useOwnAddress(page.context());
  await passGateUi(page, '/login');
  await loginUi(page, account(key));
}

test.describe('station 3: the assignment of the rapporteur (Phase 3, lot 3)', () => {
  test.describe('acting', () => {
    desktopOnly();

    test('the president assigns the proposed judge with his secret, then changes him with a reason, and the change is in the log', async ({ page }) => {
      await signIn(page, 'president.first-instance');
      await navTo(page, ASSIGNMENT.nav);
      await expect(page.getByRole('heading', { level: 1 })).toContainText(PAGE_TITLES.assignment);
      const file = page.locator('article').filter({ hasText: WAITING });
      await expect(file).toBeVisible();
      const proposed = (await file.locator('dd span.font-semibold').first().textContent())?.trim() ?? '';
      expect(proposed.length).toBeGreaterThan(0);
      await expectAccessible(page, 'assignment screen');

      // «تعيين»: the window's three lines, and the secret.
      await file.getByRole('button', { name: ASSIGNMENT.confirm, exact: true }).click();
      const dialog = page.getByRole('alertdialog');
      await expect(dialog).toBeVisible();
      for (const line of ASSIGNMENT.windowLines) await expect(dialog.getByText(line, { exact: true })).toBeVisible();
      await dialog.getByLabel(ASSIGNMENT.secret).fill('Not-the-secret-2026');
      await dialog.getByRole('button', { name: ASSIGNMENT.ok }).click();
      await expect(dialog.getByText(ASSIGNMENT.wrongSecret)).toBeVisible();
      await dialog.getByLabel(ASSIGNMENT.secret).fill(secrets().seedPassword);
      await dialog.getByRole('button', { name: ASSIGNMENT.ok }).click();
      await expect(page.locator('article').filter({ hasText: WAITING })).toHaveCount(0);

      // The file's page names its rapporteur; «تغيير القاضي المقرر» with a reason.
      await navTo(page, ASSIGNMENT.filesNav);
      await page.locator('a', { hasText: WAITING }).first().click();
      await expect(page.getByRole('heading', { level: 1 })).toContainText(PAGE_TITLES.caseFile);
      await expect(page.locator('main')).toContainText(proposed);
      await page.getByRole('button', { name: ASSIGNMENT.change, exact: true }).click();
      const change = page.getByRole('alertdialog');
      const judge = change.getByLabel(ASSIGNMENT.judge);
      const options = await judge.locator('option').allTextContents();
      expect(options.some((o) => o.includes(proposed)), 'the judge assigned is not offered').toBe(false);
      await judge.selectOption({ index: 1 });
      const chosen = (await judge.locator('option:checked').textContent({ timeout: 5_000 }))?.trim() ?? '';
      await change.getByLabel(ASSIGNMENT.reason).fill(REASON);
      await change.getByLabel(ASSIGNMENT.secret).fill(secrets().seedPassword);
      await change.getByRole('button', { name: ASSIGNMENT.ok }).click({ timeout: 10_000 });
      await expect(page.getByRole('alertdialog')).toHaveCount(0, { timeout: 15_000 });
      await expect(page.locator('main')).toContainText(chosen);

      // «قواعد التوزيع»: the rule, and the change with its reason.
      await navTo(page, ASSIGNMENT.distributionNav);
      await expect(page.getByRole('heading', { level: 1 })).toContainText(PAGE_TITLES.distribution);
      await expect(page.locator('main')).toContainText(REASON);
      await expect(page.getByRole('heading', { name: ASSIGNMENT.delegations })).toBeVisible();
      await expectAccessible(page, 'distribution screen');
    });
  });

  test('the deputy opens the assignment screen and the rule, without the delegations; a lawyer meets a 404', async ({ page, browser }) => {
    await signIn(page, 'panel.president');
    await navTo(page, ASSIGNMENT.nav);
    await expect(page.getByRole('heading', { level: 1 })).toContainText(PAGE_TITLES.assignment);
    await navTo(page, ASSIGNMENT.distributionNav);
    await expect(page.getByRole('heading', { level: 1 })).toContainText(PAGE_TITLES.distribution);
    await expect(page.getByRole('heading', { name: ASSIGNMENT.delegations })).toHaveCount(0);
    expect(await navOffers(page, ASSIGNMENT.filesNav), 'the running files are the president\'s').toBe(false);
    await expectAccessible(page, 'distribution screen, deputy');

    const other = await browser.newContext();
    try {
      const lawyerPage = await other.newPage();
      await signIn(lawyerPage, 'lawyer.plaintiff');
      expect(await navOffers(lawyerPage, ASSIGNMENT.nav)).toBe(false);
      for (const path of ['/court/assignment', '/court/distribution', '/court/files']) expect((await lawyerPage.goto(path))?.status(), path).toBe(404);
    } finally {
      await other.close();
    }
  });
});
