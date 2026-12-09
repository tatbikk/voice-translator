// Phase 3, شطر 5أ acceptance, in the browser: «تنفيذ» at the notification office, as the study draws it
// («ويتلقى مكتب التبليغ في خانة «طيات جاهزة» ما أمر القاضي بتبليغه، وينفذه بزر «تنفيذ» الذي يوزع الطيات على قنوات
// التبليغ. وتبين لوحة التتبع موقع كل طي…»). The clerk of the office finds the envelopes of the lot 4 file in
// «طيات جاهزة» — the warning's and the summons the rapporteur ordered in rapporteur-path.spec.ts, which
// Playwright runs before this file in each project (one worker, the files in the order of their names) —
// executes them with his secret, and finds them no longer on «لوحة التتبع»: the electronic ones are served by their deposit (شطر 5د). On the
// desktop he also finds the seeded file 1216 ready (DEMO_SUMMONED_FILES), and counsel of the defendant then
// reads the envelopes served in the file's services (the deposit of شطر 5د is in service-office-deposit.spec.ts). No page breaks the content
// security policy.
import { expect, test, type Browser, type Page } from '@playwright/test';
import { DEMO_ACCOUNTS, DEMO_CASES, demoEmail } from '../../src/cli/seed-data/accounts';
import { DEMO_NEW_FILES, DEMO_SUMMONED_FILES } from '../../src/cli/seed-data/cases';
import { expectAccessible, expectNoViolation, loginUi, monitor, passGateUi, secrets, useOwnAddress, type Monitor } from '../helpers/e2e';
import { ASSIGNMENT, RAPPORTEUR_PATH, SERVICE_OFFICE } from '../helpers/labels';

const account = (key: string, role?: string) => {
  const found = DEMO_ACCOUNTS.find((a) => a.email === demoEmail(key) && (role === undefined || a.role === role));
  if (!found) throw new Error(`no seeded account ${key}`);
  return found;
};

/** A demo file of the first-instance court, as its number reads («1214/8201/2026»). */
function numberOf(number: number): string {
  const demo = DEMO_CASES.find((c) => c.court === 'firstInstance' && c.number === number);
  if (!demo) throw new Error(`no seeded file ${String(number)}`);
  return `${String(demo.number)}/${String(demo.code)}/${String(demo.year)}`;
}

async function navTo(page: Page, name: string): Promise<void> {
  const link = page.getByRole('navigation', { name: ASSIGNMENT.mainNav }).getByRole('link', { name, exact: true });
  if (!(await link.isVisible())) await page.getByRole('button', { name: ASSIGNMENT.menu, exact: true }).click();
  await link.click();
}

async function signedIn(browser: Browser, key: string, role?: string): Promise<{ page: Page; mon: Monitor; close: () => Promise<void> }> {
  const context = await browser.newContext();
  await useOwnAddress(context);
  const page = await context.newPage();
  const mon = await monitor(context, page);
  await passGateUi(page, '/login');
  await loginUi(page, account(key, role));
  return { page, mon, close: () => context.close() };
}

test.describe('«مكتب التبليغ» (Phase 3, شطر 5أ)', () => {
  test('the clerk executes the ready envelopes of the lot 4 file with his secret, and the electronic envelopes are served at once, not awaiting a return', async ({ browser }, info) => {
    test.setTimeout(180_000);
    const desktop = info.project.name === 'desktop';
    const number = numberOf(DEMO_NEW_FILES.numbers[desktop ? 0 : 1]);
    const { seedPassword } = secrets();
    let caseUrl: string | null;

    // Each project its own clerk of the office: the cap of five codes per account and quarter of an hour.
    const clerk = await signedIn(browser, desktop ? 'clerk.notification' : 'clerk.notification.second');
    try {
      const { page, mon } = clerk;
      await navTo(page, SERVICE_OFFICE.office);
      await expect(page.getByRole('heading', { level: 1 })).toContainText(SERVICE_OFFICE.office);
      const ready = page.getByRole('region', { name: SERVICE_OFFICE.ready });
      const entry = ready.getByRole('listitem').filter({ hasText: number });
      await expect(entry).toBeVisible();
      if (desktop) await expect(ready.getByRole('listitem').filter({ hasText: numberOf(DEMO_SUMMONED_FILES.numbers[0]) })).toBeVisible();
      caseUrl = await entry.getByRole('link').first().getAttribute('href');
      await expectAccessible(page, 'the notification office');

      await entry.getByRole('button', { name: SERVICE_OFFICE.dispatch, exact: true }).click();
      const dialog = page.getByRole('alertdialog');
      await expect(dialog).toBeVisible();
      await dialog.getByLabel(RAPPORTEUR_PATH.secret).fill(seedPassword);
      await dialog.getByRole('button', { name: RAPPORTEUR_PATH.ok }).click();
      await expect(page.getByRole('alertdialog')).toHaveCount(0, { timeout: 20_000 });
      await page.waitForLoadState('load');

      await expect(page.getByRole('region', { name: SERVICE_OFFICE.ready }).getByRole('listitem').filter({ hasText: number })).toHaveCount(0);
      const tracking = page.getByRole('region', { name: SERVICE_OFFICE.tracking });
      // Both parties of these files stand for counsel: their envelopes are electronic, deposited and served by «تنفيذ»
      // itself (شطر 5د, art. 629), so none waits on the board for a return (that is for the clerk's and bailiff's).
      await expect(tracking).not.toContainText(number);
      await expectAccessible(page, 'the notification office, after «تنفيذ»');
      await expectNoViolation(page, mon, 'the notification office');
    } finally {
      await clerk.close();
    }

    // Counsel of the defendant reads the envelopes served in the file's services (desktop alone: the cap of
    // five codes per account and quarter of an hour, SECURITY_POLICY.secondFactor).
    if (desktop) {
      const counsel = await signedIn(browser, 'lawyer.defendants');
      try {
        const { page, mon } = counsel;
        if (!caseUrl) throw new Error('no link to the file on the board');
        expect((await page.goto(caseUrl))?.status()).toBe(200);
        await page.getByRole('tab', { name: RAPPORTEUR_PATH.servicesTab, exact: true }).click();
        const services = await page.getByRole('tabpanel').innerText();
        expect(services).toContain(SERVICE_OFFICE.served);
        expect(services).not.toContain(RAPPORTEUR_PATH.ready);
        await expectNoViolation(page, mon, 'counsel’s case page after «تنفيذ»');
      } finally {
        await counsel.close();
      }
    }
  });
});
