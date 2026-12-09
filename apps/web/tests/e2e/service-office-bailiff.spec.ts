// Phase 3, شطر 6أ acceptance, in the browser (art. 87; conception, «واجهة المفوض القضائي»): the plaintiff's lawyer
// «الأستاذة دال» finds «تعيين المفوض القضائي» in «ينتظر إجراء مني» for the seeded file 1219 (its defendant is served by a
// bailiff, none designated: seed-lot6.ts) and designates «السيد راء» from the directory of the court's bailiffs. He then
// opens «صندوق الطيات المسندة», finds the envelope with its last day of service and its printed copy, accepts it
// («قبول الطي»), starts it («بدء الإنجاز»), and declines the envelope of 1220, designated to him at filing, with a
// reason: it leaves his box. The phone project reads the same box on a narrow screen. One lawyer login and one
// bailiff login per project (the cap of five codes per account and quarter of an hour).
import { expect, test, type Browser, type Page } from '@playwright/test';
import { DEMO_ACCOUNTS, DEMO_CASES, DEMO_USERS, demoEmail } from '../../src/cli/seed-data/accounts';
import { DEMO_BAILIFF_FILES } from '../../src/cli/seed-data/cases';
import { expectAccessible, expectNoViolation, loginUi, monitor, passGateUi, useOwnAddress, type Monitor } from '../helpers/e2e';
import { ASSIGNMENT, BAILIFF } from '../helpers/labels';

const account = (key: string) => {
  const found = DEMO_ACCOUNTS.find((a) => a.email === demoEmail(key));
  if (!found) throw new Error(`no seeded account ${key}`);
  return found;
};

/** A demo file of the first-instance court, as its number reads («1219/8201/2026»). */
function numberOf(number: number): string {
  const demo = DEMO_CASES.find((c) => c.court === 'firstInstance' && c.number === number);
  if (!demo) throw new Error(`no seeded file ${String(number)}`);
  return `${String(demo.number)}/${String(demo.code)}/${String(demo.year)}`;
}

async function signedIn(browser: Browser, key: string): Promise<{ page: Page; mon: Monitor; close: () => Promise<void> }> {
  const context = await browser.newContext();
  await useOwnAddress(context);
  const page = await context.newPage();
  const mon = await monitor(context, page);
  await passGateUi(page, '/login');
  await loginUi(page, account(key));
  return { page, mon, close: () => context.close() };
}

/** The card of an envelope of the box, by the number of its file. */
const card = (page: Page, number: number) => page.getByRole('listitem').filter({ hasText: numberOf(number) });

async function confirm(page: Page): Promise<void> {
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: BAILIFF.confirm, exact: true }).click();
  await expect(page.getByRole('alertdialog')).toHaveCount(0, { timeout: 20_000 });
  await page.waitForLoadState('load');
}

test.describe('«صندوق الطيات المسندة» (Phase 3, شطر 6أ)', () => {
  test('the lawyer designates the bailiff; he accepts and starts the envelope, and declines the other with a reason', async ({ browser }, info) => {
    test.setTimeout(240_000);
    const desktop = info.project.name === 'desktop';
    const undesignated = numberOf(DEMO_BAILIFF_FILES.undesignated);
    const filing = DEMO_BAILIFF_FILES.designatedAtFiling.number;

    if (desktop) {
      const lawyer = await signedIn(browser, 'lawyer.designating');
      try {
        const { page, mon } = lawyer;
        // «ينتظر إجراء مني»: the file whose envelope waits for a bailiff, with the act that clears it.
        const waiting = page.getByRole('region', { name: new RegExp(BAILIFF.awaiting) });
        const entry = waiting.getByRole('listitem').filter({ hasText: undesignated });
        await expect(entry).toBeVisible();
        await expect(entry).toContainText(BAILIFF.designate);
        await entry.getByRole('link').first().click();
        await page.waitForURL(/\/cases\//);
        await page.getByRole('button', { name: BAILIFF.designate, exact: true }).click();
        const dialog = page.getByRole('alertdialog');
        await expect(dialog).toBeVisible();
        // A required choice among the bailiffs of the court's directory.
        await dialog.getByRole('button', { name: BAILIFF.confirm, exact: true }).click();
        await expect(dialog).toContainText(BAILIFF.designateMissing);
        await dialog.getByLabel(BAILIFF.bailiffField).selectOption({ label: (DEMO_USERS.find((u) => u.key === 'bailiff.second')?.fullName ?? '') });
        await expectAccessible(page, 'the designation window');
        await dialog.getByRole('button', { name: BAILIFF.confirm, exact: true }).click();
        await expect(page.getByRole('alertdialog')).toHaveCount(0, { timeout: 20_000 });
        await page.waitForLoadState('load');
        // The act is done: it no longer awaits the lawyer.
        await expect(page.getByRole('button', { name: BAILIFF.designate, exact: true })).toHaveCount(0);
        await expectNoViolation(page, mon, 'the case page after the designation');
      } finally {
        await lawyer.close();
      }
    }

    const bailiff = await signedIn(browser, 'bailiff.second');
    try {
      const { page, mon } = bailiff;
      const nav = page.getByRole('navigation', { name: ASSIGNMENT.mainNav }).getByRole('link', { name: BAILIFF.box, exact: true });
      if (!(await nav.isVisible())) await page.getByRole('button', { name: ASSIGNMENT.menu, exact: true }).click();
      await nav.click();
      await expect(page).toHaveURL(/\/bailiff$/);
      await expect(page.getByRole('heading', { level: 1 })).toContainText(BAILIFF.box);

      if (desktop) {
        // The envelope the lawyer gave him, with its last day of service, its printed copy and the acts granted on it.
        const given = card(page, DEMO_BAILIFF_FILES.undesignated);
        await expect(given).toBeVisible();
        await expect(given).toContainText(BAILIFF.summons);
        await expect(given).toContainText(BAILIFF.lastDay);
        await expect(given).toContainText(BAILIFF.waitingAccept);
        await expect(given.getByRole('link', { name: BAILIFF.copy })).toBeVisible();
        await expect(given.getByRole('button', { name: BAILIFF.start, exact: true })).toHaveCount(0);
        await expectAccessible(page, 'the box of the bailiff');

        await given.getByRole('button', { name: BAILIFF.accept, exact: true }).click();
        await confirm(page);
        await expect(card(page, DEMO_BAILIFF_FILES.undesignated)).toContainText(BAILIFF.accepted);
        await card(page, DEMO_BAILIFF_FILES.undesignated).getByRole('button', { name: BAILIFF.start, exact: true }).click();
        await confirm(page);
        await expect(card(page, DEMO_BAILIFF_FILES.undesignated)).toContainText(BAILIFF.inProgress);

        // The envelope designated at filing: «الاعتذار عن الطي» asks for its reason first, then leaves the box.
        const other = card(page, filing);
        await expect(other).toBeVisible();
        await other.getByRole('button', { name: BAILIFF.decline, exact: true }).click();
        const dialog = page.getByRole('alertdialog');
        await expect(dialog).toBeVisible();
        await dialog.getByRole('button', { name: BAILIFF.confirm, exact: true }).click();
        await expect(dialog).toContainText(BAILIFF.reasonMissing);
        await dialog.getByLabel(BAILIFF.reasonTitle).selectOption({ label: BAILIFF.reasonChosen });
        await dialog.getByRole('button', { name: BAILIFF.confirm, exact: true }).click();
        await expect(page.getByRole('alertdialog')).toHaveCount(0, { timeout: 20_000 });
        await page.waitForLoadState('load');
        await expect(card(page, filing)).toHaveCount(0);
        await expect(card(page, DEMO_BAILIFF_FILES.undesignated)).toBeVisible();
      } else {
        // On a phone: the envelope under way, in one column, no horizontal scroll.
        await expect(card(page, DEMO_BAILIFF_FILES.undesignated)).toContainText(BAILIFF.inProgress);
        await expect(card(page, filing)).toHaveCount(0);
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
        expect(overflow, 'no horizontal scroll').toBe(false);
        await expectAccessible(page, 'the box of the bailiff on a phone');
      }
      await expectNoViolation(page, mon, 'the box of the bailiff');
    } finally {
      await bailiff.close();
    }
  });
});
