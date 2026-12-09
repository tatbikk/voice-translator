// Phase 3, شطر 5ب acceptance, in the browser (desktop and phone): the account's lifecycle at the administrator's
// (decision 130). The administrator opens «الحساب» of a demo lawyer from «الحسابات», re-authenticated, records his
// standing «موقوف» on the bar's decision: the lawyer's open session ends at once, and he is no longer offered by the
// account switcher. Then «تعطيل الحساب» for «انتهاء المهام», and «إعادة تفعيل الحساب». Each project acts with its own
// administrator on its own lawyer, who represent nobody (seed-data/accounts.ts). No page breaks the content
// security policy, and the account's page passes the accessibility check.
import { expect, test, type Browser, type Page } from '@playwright/test';
import { DEMO_ACCOUNTS, demoEmail } from '../../src/cli/seed-data/accounts';
import { expectAccessible, expectNoViolation, loginUi, monitor, passGateUi, reauthUi, useOwnAddress, type Monitor } from '../helpers/e2e';
import { ACCOUNT_LIFECYCLE } from '../helpers/labels';

const account = (key: string) => {
  const found = DEMO_ACCOUNTS.find((a) => a.email === demoEmail(key));
  if (!found) throw new Error(`no seeded account ${key}`);
  return found;
};

const NAMES: Readonly<Record<string, string>> = { 'lawyer.lifecycle': 'الأستاذ صاد عين', 'lawyer.lifecycle.second': 'الأستاذة غين راء' };

async function signedIn(browser: Browser, key: string): Promise<{ page: Page; mon: Monitor; close: () => Promise<void> }> {
  const context = await browser.newContext();
  await useOwnAddress(context);
  const page = await context.newPage();
  const mon = await monitor(context, page);
  await passGateUi(page, '/login');
  await loginUi(page, account(key));
  return { page, mon, close: () => context.close() };
}

/** Fills the form of one act on the account's page and confirms it in the three-line window. */
async function act(page: Page, button: string, fill: (form: ReturnType<Page['locator']>) => Promise<void>): Promise<void> {
  const form = page.locator('form').filter({ has: page.getByRole('button', { name: button, exact: true }) });
  await fill(form);
  await form.getByLabel(ACCOUNT_LIFECYCLE.reference).fill(`REQ-E2E-5B-${String(Date.now())}`);
  await form.getByRole('button', { name: button, exact: true }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: ACCOUNT_LIFECYCLE.ok }).click();
  await expect(page.getByRole('alertdialog')).toHaveCount(0, { timeout: 20_000 });
  await page.waitForLoadState('load');
}

test.describe('the account’s lifecycle (Phase 3, شطر 5ب)', () => {
  test('the administrator suspends a lawyer, whose session ends at once, then disables and enables his account', async ({ browser }, info) => {
    test.setTimeout(180_000);
    const desktop = info.project.name === 'desktop';
    const lawyerKey = desktop ? 'lawyer.lifecycle' : 'lawyer.lifecycle.second';
    const lawyer = await signedIn(browser, lawyerKey);
    const admin = await signedIn(browser, desktop ? 'system-admin' : 'system-admin.second');
    try {
      const { page, mon } = admin;
      await reauthUi(page);
      await page.goto('/admin/accounts');
      await page.getByRole('link', { name: NAMES[lawyerKey] ?? '', exact: true }).click();
      await expect(page.getByRole('heading', { level: 1 })).toContainText(NAMES[lawyerKey] ?? '');
      await expect(page.getByText(ACCOUNT_LIFECYCLE.account, { exact: true }).first()).toBeVisible();
      await expectAccessible(page, '«الحساب»');

      // «تغيير وضعية المحامي»: suspended, on the bar's decision.
      await act(page, ACCOUNT_LIFECYCLE.standing, async (form) => {
        await form.getByLabel(ACCOUNT_LIFECYCLE.newStanding).selectOption({ label: ACCOUNT_LIFECYCLE.suspended });
        await form.getByLabel(ACCOUNT_LIFECYCLE.reason).selectOption({ label: ACCOUNT_LIFECYCLE.barDecision });
      });
      await expect(page.locator('main')).toContainText(ACCOUNT_LIFECYCLE.suspendedState);

      // The lawyer's session ended in the act: his next page leads to the login.
      await lawyer.page.goto('/dashboard');
      await expect(lawyer.page).toHaveURL(/\/login/);

      // «تعطيل الحساب», then «إعادة تفعيل الحساب».
      await act(page, ACCOUNT_LIFECYCLE.disable, async (form) => {
        await form.getByLabel(ACCOUNT_LIFECYCLE.reason).selectOption({ label: ACCOUNT_LIFECYCLE.endOfDuties });
      });
      await expect(page.getByTestId('account-state')).toHaveText(ACCOUNT_LIFECYCLE.disabledState);
      await act(page, ACCOUNT_LIFECYCLE.enable, async (form) => {
        await form.getByLabel(ACCOUNT_LIFECYCLE.reason).selectOption({ label: ACCOUNT_LIFECYCLE.errorCorrection });
      });
      await expect(page.getByTestId('account-state')).toHaveText(ACCOUNT_LIFECYCLE.activeState);
      // Still suspended: enabling the account gives back no standing.
      await expect(page.locator('main')).toContainText(ACCOUNT_LIFECYCLE.suspendedState);
      await expectAccessible(page, '«الحساب», after the acts');
      await expectNoViolation(page, mon, '«الحساب»');
    } finally {
      await admin.close();
      await lawyer.close();
    }
  });
});
