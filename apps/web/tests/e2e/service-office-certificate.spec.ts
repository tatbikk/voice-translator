// Phase 3, شطر 6ب acceptance, in the browser, on a phone (the bailiff records from his phone; arts. 84 and 85): «السيدة شين»
// finds in «صندوق الطيات المسندة» the envelope of the seeded file 1221 (DEMO_BAILIFF_FILES.localAuthority: its defendant
// is a territorial collectivity, designated to her at filing), sees the warning of art. 84, accepts and starts it, then
// opens «تحرير شهادة التسليم» and records «سلم»: the form refuses a delivery without the visa, then with it and her signing
// secret the certificate is signed and the envelope leaves her box. The plaintiff's lawyer «الأستاذ ثاء ميم», who designated
// her, finds the notification of the certificate. The phone project alone, and after the spec of شطر 6أ (it reads the same
// box: the file name sorts after it); one login per account (the cap of five codes per account and quarter of an hour).
import { expect, test, type Browser, type Page } from '@playwright/test';
import { DEMO_ACCOUNTS, DEMO_CASES, demoEmail } from '../../src/cli/seed-data/accounts';
import { DEMO_BAILIFF_FILES } from '../../src/cli/seed-data/cases';
import { expectAccessible, expectNoViolation, loginUi, monitor, passGateUi, secrets, useOwnAddress, type Monitor } from '../helpers/e2e';
import { ASSIGNMENT, BAILIFF, CERTIFICATE, TOP_BAR } from '../helpers/labels';

const FILE = DEMO_BAILIFF_FILES.localAuthority.number;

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
  const context = await browser.newContext({ viewport: { width: 412, height: 915 } });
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
  await dialog.getByRole('button', { name: BAILIFF.confirm, exact: true }).click();
  await expect(page.getByRole('alertdialog')).toHaveCount(0, { timeout: 20_000 });
  await page.waitForLoadState('load');
}

test.describe('«تحرير شهادة التسليم» (Phase 3, شطر 6ب)', () => {
  test('the bailiff records «سلم» to a territorial collectivity with the visa and his secret, and the designating lawyer is told', async ({ browser }, info) => {
    test.skip(info.project.name !== 'phone', 'the bailiff records from his phone; one certificate for the seeded file');
    test.setTimeout(240_000);
    const number = numberOf(FILE);
    const { seedPassword } = secrets();

    const bailiff = await signedIn(browser, 'bailiff.second');
    try {
      const { page, mon } = bailiff;
      const nav = page.getByRole('navigation', { name: ASSIGNMENT.mainNav }).getByRole('link', { name: BAILIFF.box, exact: true });
      if (!(await nav.isVisible())) await page.getByRole('button', { name: ASSIGNMENT.menu, exact: true }).click();
      await nav.click();
      await expect(page).toHaveURL(/\/bailiff$/);
      const card = () => page.getByRole('listitem').filter({ hasText: number });
      await expect(card()).toBeVisible();
      // The warning of art. 84, for a party that is a territorial collectivity.
      await expect(card()).toContainText(CERTIFICATE.warning);
      // The certificate is not offered before «بدء الإنجاز».
      await expect(card().getByRole('button', { name: CERTIFICATE.open, exact: true })).toHaveCount(0);

      await card().getByRole('button', { name: BAILIFF.accept, exact: true }).click();
      await confirm(page);
      await card().getByRole('button', { name: BAILIFF.start, exact: true }).click();
      await confirm(page);
      await expect(card()).toContainText(BAILIFF.inProgress);

      await card().getByRole('button', { name: CERTIFICATE.open, exact: true }).click();
      const form = card().getByRole('form');
      await expect(form).toBeVisible();
      await form.getByRole('radio', { name: CERTIFICATE.served, exact: true }).check();
      await form.getByLabel(CERTIFICATE.recipientName, { exact: true }).fill('السيد باء جيم');
      await form.getByLabel(CERTIFICATE.capacity, { exact: true }).selectOption({ label: CERTIFICATE.capacityChosen });
      await form.getByLabel(CERTIFICATE.signature, { exact: true }).selectOption({ label: CERTIFICATE.signatureChosen });
      await form.getByLabel(CERTIFICATE.secret, { exact: true }).fill(seedPassword);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
      expect(overflow, 'no horizontal scroll with the form open').toBe(false);
      await expectAccessible(page, 'the certificate form on a phone');

      // A delivery to a territorial collectivity needs the visa (art. 84): refused before anything is sent.
      await form.getByRole('button', { name: CERTIFICATE.sign, exact: true }).click();
      await expect(form).toContainText(CERTIFICATE.visaMissing);
      await expect(page.getByRole('alertdialog')).toHaveCount(0);
      await form.getByLabel(CERTIFICATE.visa, { exact: true }).selectOption({ label: CERTIFICATE.visaChosen });
      await form.getByRole('button', { name: CERTIFICATE.sign, exact: true }).click();
      const dialog = page.getByRole('alertdialog');
      await expect(dialog).toBeVisible();
      await expect(dialog).toContainText(CERTIFICATE.effect);
      await confirm(page);

      // The envelope has left her box.
      await expect(card()).toHaveCount(0);
      await expectNoViolation(page, mon, 'the box of the bailiff after the certificate');
    } finally {
      await bailiff.close();
    }

    // The lawyer who designated her finds the notification of the certificate.
    const lawyer = await signedIn(browser, 'lawyer.designating');
    try {
      const { page, mon } = lawyer;
      await page.goto('/notifications');
      await expect(page.getByRole('heading', { level: 1 })).toContainText(TOP_BAR.notifications);
      const entry = page.getByRole('listitem').filter({ hasText: CERTIFICATE.notification }).filter({ hasText: number });
      await expect(entry.first()).toBeVisible();
      await expectNoViolation(page, mon, 'the notifications of the designating lawyer');
    } finally {
      await lawyer.close();
    }
  });
});
