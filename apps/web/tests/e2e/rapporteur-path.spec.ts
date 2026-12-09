// Phase 3, lot 4 acceptance, in the browser (lot 4ز): station 4 at the rapporteur's, as the conception
// draws it. The rapporteur finds in «ملفات جديدة» a file the president assigned to her and she has not
// opened, opens it, reads «الفحص الأولي», issues «إنذار بتصحيح المسطرة» on a ground with its days and her
// secret, sets the hearing from «جدول جلسات الهيئة» (the proposed one), orders the summons with her secret,
// and refers the file to the prosecution on a ground of the referral table. The prosecutor then finds the
// file in «جدول الجلسة» and among his referrals; counsel of the defendant opens the file and sees none of
// the envelopes ready at the notification office. No page breaks the content security policy.
// Each project acts on a seeded new file of its own (apps/web/src/cli/seed-data/cases.ts, DEMO_NEW_FILES);
// the prosecutor, whose account other specs log in with, is checked on the desktop project alone (the cap
// of five codes per account and quarter of an hour, SECURITY_POLICY.secondFactor).
import { expect, test, type Browser, type Page } from '@playwright/test';
import { DEMO_ACCOUNTS, DEMO_CASES, demoEmail } from '../../src/cli/seed-data/accounts';
import { DEMO_NEW_FILES } from '../../src/cli/seed-data/cases';
import { expectAccessible, expectNoViolation, loginUi, monitor, passGateUi, secrets, useOwnAddress, type Monitor } from '../helpers/e2e';
import { ASSIGNMENT, OFFICES, PAGE_TITLES, RAPPORTEUR_PATH } from '../helpers/labels';

const account = (key: string, role?: string) => {
  const found = DEMO_ACCOUNTS.find((a) => a.email === demoEmail(key) && (role === undefined || a.role === role));
  if (!found) throw new Error(`no seeded account ${key}`);
  return found;
};

/** The new file each project acts on, as its number reads («1214/8201/2026»). */
function fileNumber(project: string): string {
  const number = DEMO_NEW_FILES.numbers[project === 'desktop' ? 0 : 1];
  const demo = DEMO_CASES.find((c) => c.court === 'firstInstance' && c.number === number);
  if (!demo) throw new Error(`no seeded new file for ${project}`);
  return `${String(demo.number)}/${String(demo.code)}/${String(demo.year)}`;
}

const REFERRAL_REASON = 'يتبين من وثائق الملف أن المدعى عليه ناقص الأهلية، ولم يرد ذلك في المقال (معطى مفترض لبيئة العرض)';

/** An entry of the top bar: on a phone the menu button opens the entries first. */
async function navTo(page: Page, name: string): Promise<void> {
  const link = page.getByRole('navigation', { name: ASSIGNMENT.mainNav }).getByRole('link', { name, exact: true });
  if (!(await link.isVisible())) await page.getByRole('button', { name: ASSIGNMENT.menu, exact: true }).click();
  await link.click();
}

/** Confirms the open window, its secret given when asked, and waits for the page it reloads. */
async function confirmWindow(page: Page, secret: string | null): Promise<void> {
  const dialog = page.getByRole('alertdialog');
  if (secret !== null) await dialog.getByLabel(RAPPORTEUR_PATH.secret).fill(secret);
  await dialog.getByRole('button', { name: RAPPORTEUR_PATH.ok }).click();
  await expect(page.getByRole('alertdialog')).toHaveCount(0, { timeout: 20_000 });
  await page.waitForLoadState('load');
}

async function openAct(page: Page, label: string): Promise<void> {
  await page.getByRole('complementary').getByRole('button', { name: label, exact: true }).click();
  await expect(page.getByRole('alertdialog')).toBeVisible();
}

async function servicesTab(page: Page): Promise<string> {
  await page.getByRole('tab', { name: RAPPORTEUR_PATH.servicesTab, exact: true }).click();
  return page.getByRole('tabpanel').innerText();
}

/** Signs in a fresh context of the browser, with its own address and CSP monitor. */
async function signedIn(browser: Browser, key: string, role?: string): Promise<{ page: Page; mon: Monitor; close: () => Promise<void> }> {
  // The project's options (device, locale, base address) apply to a context the test opens.
  const context = await browser.newContext();
  await useOwnAddress(context);
  const page = await context.newPage();
  const mon = await monitor(context, page);
  await passGateUi(page, '/login');
  await loginUi(page, account(key, role));
  return { page, mon, close: () => context.close() };
}

test.describe('station 4 at the rapporteur’s (Phase 3, lot 4ز)', () => {
  test('the rapporteur opens a new file, reviews it, warns, sets the hearing and summons; the prosecutor reads the roll; counsel sees no ready envelope', async ({ browser }, info) => {
    test.setTimeout(240_000);
    const desktop = info.project.name === 'desktop';
    const number = fileNumber(info.project.name);
    const { seedPassword } = secrets();

    const judge = await signedIn(browser, 'judge.rapporteur', 'JUDGE_RAPPORTEUR');
    let caseUrl: string | undefined;
    try {
      const { page, mon } = judge;
      // «ملفات جديدة»: the file assigned by the president, «لم يفتح بعد»; opened from the box.
      await expect(page.getByRole('heading', { name: new RegExp(RAPPORTEUR_PATH.newFiles) }).first()).toBeVisible();
      const entry = page.locator('li').filter({ hasText: number }).filter({ has: page.getByRole('button', { name: RAPPORTEUR_PATH.open }) });
      await expect(entry).toBeVisible();
      await expect(entry).toContainText(RAPPORTEUR_PATH.notOpened);
      await entry.getByRole('button', { name: RAPPORTEUR_PATH.open }).click();
      await page.waitForURL(/\/cases\/[0-9a-f-]{36}$/);
      caseUrl = page.url();
      await expect(page.getByRole('heading', { level: 1 })).toContainText(PAGE_TITLES.caseFile);
      await expect(page.locator('main')).toContainText(number);

      // «الفحص الأولي», the rapporteur's alone.
      await expect(page.getByRole('heading', { name: RAPPORTEUR_PATH.review, exact: true })).toBeVisible();
      await expectAccessible(page, 'case page, new file');

      // «إنذار بتصحيح المسطرة»: a ground of art. 11 and the condition named, the days, the secret.
      await openAct(page, RAPPORTEUR_PATH.cure);
      const cure = page.getByRole('alertdialog');
      await cure.getByRole('checkbox', { name: new RegExp(RAPPORTEUR_PATH.conditionsGround) }).check();
      await cure.getByRole('checkbox', { name: RAPPORTEUR_PATH.capacity, exact: true }).check();
      await cure.getByLabel(RAPPORTEUR_PATH.days).fill('15');
      await confirmWindow(page, seedPassword);
      expect(await servicesTab(page)).toContain(RAPPORTEUR_PATH.ready);

      // «تعيين الجلسة»: the proposed hearing of «جدول جلسات الهيئة», chosen by default.
      await openAct(page, RAPPORTEUR_PATH.hearingSet);
      const hearing = page.getByRole('alertdialog');
      await expect(hearing.getByText(RAPPORTEUR_PATH.proposed, { exact: true })).toBeVisible();
      await expect(hearing.getByRole('radio', { checked: true })).toHaveCount(1);
      await confirmWindow(page, null);

      // «استدعاء الأطراف وتبليغ المقال الافتتاحي», signed.
      await openAct(page, RAPPORTEUR_PATH.summons);
      await confirmWindow(page, seedPassword);
      await expect(page.getByRole('complementary').getByRole('button', { name: RAPPORTEUR_PATH.summons, exact: true })).toHaveCount(0);

      // «إحالة على النيابة العامة», on the ground of art. 18 of the referral table, reasoned and signed.
      if (desktop) {
        await openAct(page, RAPPORTEUR_PATH.referral);
        const referral = page.getByRole('alertdialog');
        await referral.getByRole('radio', { name: /المادة 18/ }).check();
        await referral.getByLabel(RAPPORTEUR_PATH.referralReason).fill(REFERRAL_REASON);
        await confirmWindow(page, seedPassword);
      }
      await expectNoViolation(page, mon, 'the rapporteur’s path');
    } finally {
      await judge.close();
    }

    // The prosecutor of the court: «جدول الجلسة» names the file, and the referral is in his space.
    if (desktop) {
      const prosecutor = await signedIn(browser, 'prosecution');
      try {
        const { page, mon } = prosecutor;
        await expect(page.locator('main')).toContainText(OFFICES.principalParty);
        await expect(page.locator('main')).toContainText(number);
        await navTo(page, RAPPORTEUR_PATH.hearingRoll);
        await expect(page.getByRole('heading', { level: 1 })).toContainText(RAPPORTEUR_PATH.hearingRoll);
        await expect(page.locator('main')).toContainText(number);
        await expectAccessible(page, 'hearing roll, prosecutor');
        await expectNoViolation(page, mon, 'the prosecutor’s roll');
      } finally {
        await prosecutor.close();
      }
    }

    // Counsel of the defendant opens the file: no envelope ready at the notification office is his to see.
    const counsel = await signedIn(browser, 'lawyer.defendants');
    try {
      const { page, mon } = counsel;
      if (!caseUrl) throw new Error('the rapporteur did not reach the file’s page');
      const res = await page.goto(caseUrl);
      expect(res?.status()).toBe(200);
      const services = await servicesTab(page);
      expect(services).toContain(RAPPORTEUR_PATH.noEnvelope);
      expect(services).not.toContain(RAPPORTEUR_PATH.ready);
      await expect(page.getByRole('heading', { name: RAPPORTEUR_PATH.review, exact: true })).toHaveCount(0);
      await expectNoViolation(page, mon, 'counsel’s case page');
    } finally {
      await counsel.close();
    }
  });
});
