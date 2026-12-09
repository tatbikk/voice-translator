// Phase 3, شطر 5د acceptance, in the browser (desktop alone: the cap of five codes per account and quarter of an
// hour): the notification office executes the seeded file 1218 (DEMO_SUMMONED_FILES) with the clerk's secret, and
// «تنفيذ» deposits its electronic envelopes in the lawyers' accounts (art. 629). The plaintiff's lawyer then finds
// a legal notification for the file, his own summons and its copy among the documents and not the defendant's, the
// receipt notice in «التبليغات» and the time to appear running. Independent of
// service-office.spec.ts (it executes its own seeded file).
import { expect, test, type Browser, type Page } from '@playwright/test';
import { DEMO_ACCOUNTS, DEMO_CASES, demoEmail } from '../../src/cli/seed-data/accounts';
import { expectAccessible, expectNoViolation, loginUi, monitor, passGateUi, secrets, useOwnAddress, type Monitor } from '../helpers/e2e';
import { ASSIGNMENT, DEPOSIT, RAPPORTEUR_PATH, SERVICE_OFFICE } from '../helpers/labels';

const FILE = 1218;

const account = (key: string) => {
  const found = DEMO_ACCOUNTS.find((a) => a.email === demoEmail(key));
  if (!found) throw new Error(`no seeded account ${key}`);
  return found;
};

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

async function tabText(page: Page, name: string): Promise<string> {
  await page.getByRole('tab', { name, exact: true }).click();
  return page.getByRole('tabpanel').innerText();
}

test.describe('the electronic deposit and the receipt notice (Phase 3, شطر 5د)', () => {
  test('«تنفيذ» deposits the summons in the lawyers’ accounts: notice, copy, receipt notice and the running limit, each party its own', async ({ browser }, info) => {
    test.skip(info.project.name !== 'desktop', 'one execution of the seeded file, and the cap of codes per account');
    test.setTimeout(240_000);
    const number = numberOf(FILE);
    const { seedPassword } = secrets();
    let caseUrl: string | null;

    const clerk = await signedIn(browser, 'clerk.notification.second');
    try {
      const { page, mon } = clerk;
      const link = page.getByRole('navigation', { name: ASSIGNMENT.mainNav }).getByRole('link', { name: SERVICE_OFFICE.office, exact: true });
      if (!(await link.isVisible())) await page.getByRole('button', { name: ASSIGNMENT.menu, exact: true }).click();
      await link.click();
      const entry = page.getByRole('region', { name: SERVICE_OFFICE.ready }).getByRole('listitem').filter({ hasText: number });
      await expect(entry).toBeVisible();
      caseUrl = await entry.getByRole('link').first().getAttribute('href');
      await entry.getByRole('button', { name: SERVICE_OFFICE.dispatch, exact: true }).click();
      const dialog = page.getByRole('alertdialog');
      await expect(dialog).toBeVisible();
      await dialog.getByLabel(RAPPORTEUR_PATH.secret).fill(seedPassword);
      await dialog.getByRole('button', { name: RAPPORTEUR_PATH.ok }).click();
      await expect(page.getByRole('alertdialog')).toHaveCount(0, { timeout: 20_000 });
      await page.waitForLoadState('load');
      await expect(page.getByRole('region', { name: SERVICE_OFFICE.ready }).getByRole('listitem').filter({ hasText: number })).toHaveCount(0);
      await expectNoViolation(page, mon, 'the notification office after the deposit');
    } finally {
      await clerk.close();
    }
    if (!caseUrl) throw new Error('no link to the file on the board');

    // The plaintiff's lawyer (counsel of a summoned party, as the defendant's; the defendant's lawyer is not signed in
    // here, his codes being spent by the other specs within the quarter hour): the legal notification, his summons and
    // its copy and never the other party's (art. 81: the summons carries its party's code), the receipt notice, the
    // running time to appear.
    const plaintiff = await signedIn(browser, 'lawyer.plaintiff');
    try {
      const { page, mon } = plaintiff;
      expect((await page.goto(caseUrl))?.status()).toBe(200);
      const documents = page.getByRole('tabpanel');
      // The summons and its printed copy, both titled alike: two rows for one party, four if the other's were seen. The
      // copy is printed by the worker, behind the jobs the seed left (the demo files of every lot): the page is read again
      // until it is there.
      await expect(async () => {
        await page.reload();
        await page.getByRole('tab', { name: DEPOSIT.documentsTab, exact: true }).click();
        await expect(documents.getByRole('rowheader').filter({ hasText: DEPOSIT.summons })).toHaveCount(2, { timeout: 2_000 });
      }).toPass({ timeout: 60_000 });
      const notifications = await tabText(page, DEPOSIT.notificationsTab);
      expect(notifications).toContain(DEPOSIT.legalNotification);
      expect(notifications).toContain(number);
      const services = await tabText(page, RAPPORTEUR_PATH.servicesTab);
      expect(services).toContain(DEPOSIT.receiptNotice);
      // A lawyer's professional account: the receipt notice is no provisional value (open question 2).
      expect(services).not.toContain(DEPOSIT.provisional);
      expect(await tabText(page, DEPOSIT.deadlinesTab)).toContain(DEPOSIT.appearanceLimit);
      await expectAccessible(page, 'counsel of a party served, the services');
      await expectNoViolation(page, mon, 'counsel of a party served after the deposit');
    } finally {
      await plaintiff.close();
    }
  });
});
