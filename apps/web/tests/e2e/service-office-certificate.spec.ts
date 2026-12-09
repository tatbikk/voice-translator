// Phase 3, شطر 6ب-2 acceptance (decision 142), in the browser, on a phone (the bailiff files from the field; art. 85): «السيدة شين»
// finds in «صندوق الطيات المسندة» the envelope of the seeded file 1221 (DEMO_BAILIFF_FILES.localAuthority: its defendant
// is a territorial collectivity, designated to her at filing), sees the warning of art. 84, accepts and starts it, then
// opens «إيداع شهادة التسليم», files the scan of her certificate with the date of her act, her note and her signing secret,
// and the envelope leaves her box. The plaintiff's lawyer «الأستاذ ثاء ميم», who designated her, finds the notification.
// Then the demo rapporteur, on a desktop screen, finds «شهادات تنتظر ترتيب أثرها» on the file, opens the scan, and draws
// «ثبوت التسليم» at the date he reads, signed. The phone project alone, and after the spec of شطر 6أ (it reads the same
// box: the file name sorts after it); one login per account (the cap of five codes per account and quarter of an hour).
import { expect, test, type Browser, type Page } from '@playwright/test';
import { DEMO_ACCOUNTS, DEMO_CASES, demoEmail } from '../../src/cli/seed-data/accounts';
import { DEMO_BAILIFF_FILES } from '../../src/cli/seed-data/cases';
import { expectAccessible, expectNoViolation, loginUi, monitor, passGateUi, secrets, useOwnAddress, type Monitor } from '../helpers/e2e';
import { ASSIGNMENT, BAILIFF, CERTIFICATE, TOP_BAR } from '../helpers/labels';

const PDF = (note: string) => Buffer.from(`%PDF-1.4\n% ${note}\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n`, 'latin1');

const FILE = DEMO_BAILIFF_FILES.localAuthority.number;
const NOTE = 'سلمت الشهادة إلى مكتب الاستقبال بمقر الجماعة، ووقع المتسلم بحضوري'; // the note of the certificate, as she writes it (fictitious)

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

async function signedIn(browser: Browser, key: string, desktop = false): Promise<{ page: Page; mon: Monitor; close: () => Promise<void> }> {
  const context = await browser.newContext(desktop ? { viewport: { width: 1280, height: 900 }, isMobile: false, hasTouch: false } : { viewport: { width: 412, height: 915 } });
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

test.describe('«إيداع شهادة التسليم» (Phase 3, شطر 6ب-2)', () => {
  test('the bailiff files the scan of her certificate with her note and her secret, the designating lawyer is told, and the rapporteur draws its effect', async ({ browser }, info) => {
    test.skip(info.project.name !== 'phone', 'the bailiff files from her phone; one certificate for the seeded file');
    test.setTimeout(240_000);
    const startedAt = Date.now();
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
      // No visa and no outcome: the scan, the date of the act, the note, the secret.
      await expect(form.getByRole('radio')).toHaveCount(0);
      await expect(form.locator('input[type=file]')).toHaveAttribute('accept', 'application/pdf,image/*');
      await form.getByLabel(CERTIFICATE.secret, { exact: true }).fill(seedPassword);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
      expect(overflow, 'no horizontal scroll with the form open').toBe(false);
      await expectAccessible(page, 'the certificate form on a phone');

      // Refused before anything is sent: no scan, then no note.
      await form.getByRole('button', { name: CERTIFICATE.sign, exact: true }).click();
      await expect(form).toContainText(CERTIFICATE.fileMissing);
      await form.locator('input[type=file]').setInputFiles({ name: 'certificate.pdf', mimeType: 'application/pdf', buffer: PDF('bailiff certificate') });
      await form.getByRole('button', { name: CERTIFICATE.sign, exact: true }).click();
      await expect(form).toContainText(CERTIFICATE.noteMissing);
      await expect(page.getByRole('alertdialog')).toHaveCount(0);
      await form.getByLabel(CERTIFICATE.note, { exact: true }).fill(NOTE);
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

    // The rapporteur reads the scan and draws its effect (decision 142), on a desktop screen.
    const judge = await signedIn(browser, 'judge.rapporteur', true);
    try {
      const { page, mon } = judge;
      await page.goto('/cases');
      await page.getByRole('link', { name: new RegExp(String(FILE)) }).first().click();
      await page.waitForURL(/\/cases\/[0-9a-f-]{36}$/);
      const section = page.getByRole('region', { name: CERTIFICATE.assessTitle });
      await expect(section).toBeVisible();
      await expect(section).toContainText(NOTE);
      await expect(section.getByRole('link', { name: CERTIFICATE.assessOpen, exact: true })).toHaveAttribute('href', /\/documents\/[0-9a-f-]{36}\/file$/);
      await expectAccessible(page, 'the certificates to assess');
      // The date he reads, between the dispatch (before this test began) and now: the start of the current minute, once
      // a minute has passed since the test began.
      while (Math.floor(Date.now() / 60_000) <= Math.floor(startedAt / 60_000)) await page.waitForTimeout(1000);
      const read = new Date().toLocaleString('sv-SE', { timeZone: 'Africa/Casablanca' }).slice(0, 16).replace(' ', 'T');
      await section.getByLabel(CERTIFICATE.assessOccurredAt, { exact: true }).fill(read);
      await section.getByLabel(CERTIFICATE.secret, { exact: true }).fill(seedPassword);
      await section.getByRole('button', { name: new RegExp(CERTIFICATE.assessServed) }).click();
      const window = page.getByRole('alertdialog');
      await expect(window).toBeVisible();
      await expect(window).toContainText(CERTIFICATE.assessEffect);
      await confirm(page);
      // Its effect is drawn once: the section is gone.
      await expect(page.getByRole('region', { name: CERTIFICATE.assessTitle })).toHaveCount(0);
      await expectNoViolation(page, mon, 'the file of the rapporteur after the effect');
    } finally {
      await judge.close();
    }
  });
});
