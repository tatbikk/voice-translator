// Phase 3, شطر 6ج acceptance (art. 86; decision 105), in the browser, on a desktop screen: the rapporteur «القاضية راء سين»
// (her own account, so that the demo rapporteur's cap of codes is not reached) opens the seeded file 1223, whose defendant's
// service failed (DEMO_FAILED_SERVICE_FILES), finds «الأطراف الذين تعذر تبليغهم» and takes «الاستعلام عن العنوان»: an address
// comes from the simulated database of the card. Then the notification clerk writes «محضر تعذر التبليغ» with her secret.
// One sign-in per account (the cap of five codes per account and quarter of an hour).
import { expect, test, type Browser, type Page } from '@playwright/test';
import { DEMO_ACCOUNTS, DEMO_CASES, demoEmail } from '../../src/cli/seed-data/accounts';
import { DEMO_FAILED_SERVICE_FILES } from '../../src/cli/seed-data/cases';
import { desktopOnly, expectAccessible, expectNoViolation, loginUi, monitor, passGateUi, secrets, useOwnAddress, type Monitor } from '../helpers/e2e';
import { SERVICE_FAILURE } from '../helpers/labels';

desktopOnly();

const FILE = DEMO_FAILED_SERVICE_FILES.files[1];

const account = (key: string) => {
  const found = DEMO_ACCOUNTS.find((a) => a.email === demoEmail(key));
  if (!found) throw new Error(`no seeded account ${key}`);
  return found;
};

async function signedIn(browser: Browser, key: string): Promise<{ page: Page; mon: Monitor; close: () => Promise<void> }> {
  const context = await browser.newContext();
  await useOwnAddress(context);
  const page = await context.newPage();
  const mon = await monitor(context, page);
  await passGateUi(page, '/login');
  await loginUi(page, account(key));
  return { page, mon, close: () => context.close() };
}

async function confirm(page: Page): Promise<void> {
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: SERVICE_FAILURE.ok, exact: true }).click();
  await expect(page.getByRole('alertdialog')).toHaveCount(0, { timeout: 20_000 });
  await page.waitForLoadState('load');
}

test.describe('impossible service (Phase 3, شطر 6ج)', () => {
  test('the rapporteur looks the address up, then the notification clerk writes the minutes', async ({ browser }) => {
    test.setTimeout(240_000);
    const demo = DEMO_CASES.find((c) => c.court === 'firstInstance' && c.number === FILE.number);
    if (!demo) throw new Error('no seeded file');
    const number = `${String(demo.number)}/${String(demo.code)}/${String(demo.year)}`;
    const { seedPassword } = secrets();

    const judge = await signedIn(browser, FILE.judge);
    let caseUrl: string | undefined;
    try {
      const { page, mon } = judge;
      await page.goto('/cases');
      await page.getByRole('link').filter({ hasText: number }).first().click();
      await page.waitForURL(/\/cases\/[0-9a-f-]{36}$/);
      caseUrl = page.url();
      const section = page.getByRole('region', { name: SERVICE_FAILURE.title });
      await expect(section).toBeVisible();
      await expect(section).toContainText(SERVICE_FAILURE.notYet);
      // Only the acts the party meets: the look-up and the exhaustion (the minutes are the clerk's); none of them in the bar.
      await expect(section.getByRole('button', { name: SERVICE_FAILURE.lookup, exact: true })).toBeVisible();
      await expect(section.getByRole('button', { name: SERVICE_FAILURE.minutes, exact: true })).toHaveCount(0);
      await expect(page.getByRole('complementary').getByText(SERVICE_FAILURE.lookup, { exact: true })).toHaveCount(0);
      await expectAccessible(page, 'the impossible service section');

      await section.getByRole('button', { name: SERVICE_FAILURE.lookup, exact: true }).click();
      await confirm(page);
      const after = page.getByRole('region', { name: SERVICE_FAILURE.title });
      await expect(after).toContainText(SERVICE_FAILURE.found);
      await expect(after.getByRole('button', { name: SERVICE_FAILURE.lookup, exact: true })).toHaveCount(0);
      await expectNoViolation(page, mon, 'the rapporteur after the look-up');
    } finally {
      await judge.close();
    }

    const clerk = await signedIn(browser, 'clerk.notification.second');
    try {
      const { page, mon } = clerk;
      if (!caseUrl) throw new Error('the rapporteur did not reach the file');
      await page.goto(caseUrl);
      const section = page.getByRole('region', { name: SERVICE_FAILURE.title });
      await expect(section).toBeVisible();
      await expect(section.getByRole('button', { name: SERVICE_FAILURE.lookup, exact: true })).toHaveCount(0);
      await section.getByLabel(SERVICE_FAILURE.secret).fill(seedPassword);
      await section.getByRole('button', { name: SERVICE_FAILURE.minutes, exact: true }).click();
      await confirm(page);
      await expect(page.getByRole('region', { name: SERVICE_FAILURE.title })).toBeVisible();
      await expect(page.getByRole('region', { name: SERVICE_FAILURE.title })).toContainText(SERVICE_FAILURE.minutesDone);
      await expectNoViolation(page, mon, 'the clerk after the minutes');
    } finally {
      await clerk.close();
    }
  });
});
