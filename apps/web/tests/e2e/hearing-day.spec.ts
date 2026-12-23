// Phase 5, lot 5أ: the day of a hearing, in the browser (desktop project). The president of the first commercial panel («القاضي
// عين») finds in «جدول الجلسة» the hearing the demo rapporteur filled, fixes its composition, changes it with a reason, decides
// that it is held electronically, sees that on the roll and on the public «جدول الجلسات», and opens «ورقة الجلسة» of its files:
// no box of the prosecution for a file not referred to it, two separate ones for a file that is. The hearing clerk reads the same
// roll with no link to a sheet and without the reason of the change. The composition is written once: the path runs once on a
// fresh database.
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { DEMO_ACCOUNTS, DEMO_CASES, DEMO_COURTS, DEMO_USERS, demoEmail } from '../../src/cli/seed-data/accounts';
import { desktopOnly, expectAccessible, expectNoViolation, loginUi, monitor, passGateUi, useOwnAddress, type Monitor } from '../helpers/e2e';
import { FORMS, HEARING_DAY } from '../helpers/labels';

desktopOnly();

/** summoned by the demo rapporteur, listed with the files of the notification office */
const LISTED_FILE = 1216;
/** referred to the prosecution (seed-data/prosecution.ts) */
const REFERRED_FILE = 1237;
const REASON = 'تعذر حضور العضو الأول (سبب مفترض لاختبار المسار)';

const account = (key: string) => {
  const found = DEMO_ACCOUNTS.find((a) => a.email === demoEmail(key));
  if (!found) throw new Error(`no seeded account ${key}`);
  return found;
};

const nameOf = (key: string) => {
  const found = DEMO_USERS.find((u) => u.key === key);
  if (!found) throw new Error(`no seeded user ${key}`);
  return found.fullName;
};

const demoCase = (n: number) => {
  const demo = DEMO_CASES.find((c) => c.court === 'firstInstance' && c.number === n);
  if (!demo) throw new Error(`no seeded file ${String(n)}`);
  return demo;
};

const numberOf = (n: number) => {
  const demo = demoCase(n);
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

/** From «جدول الجلسة» of the court to the roll of the hearing that lists the file; returns its address. */
async function openHearingOf(page: Page, file: number): Promise<string> {
  await page.goto('/court/hearing-roll');
  const card = page.locator('main section').filter({ hasText: numberOf(file) }).first();
  await card.getByRole('link', { name: HEARING_DAY.open }).click();
  await page.waitForURL(/\/court\/hearings\/[0-9a-f-]{36}$/);
  return page.url();
}

const moroccoDate = (at: string) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Casablanca', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(at));

test.describe('the day of a hearing (Phase 5, lot 5أ)', () => {
  test('the president fixes the composition and the mode; the clerk reads the roll without sheets nor reason', async ({ browser }) => {
    test.setTimeout(300_000);
    const personas: Persona[] = [];
    try {
      const president = await persona(browser, 'panel.president');
      personas.push(president);
      const { page } = president;
      const hearing = await openHearingOf(page, LISTED_FILE);
      const composition = page.getByTestId('composition');
      await expect(composition).toContainText(HEARING_DAY.noComposition);
      await expect(page.locator(`tr[data-case="${numberOf(LISTED_FILE)}"]`)).toBeVisible();
      // Several files, their parties in different states of service, each said in words.
      const states = await page.locator('main [data-service]').evaluateAll((marks) => [...new Set(marks.map((m) => m.getAttribute('data-service')))]);
      expect(states.length).toBeGreaterThan(1);
      await expectAccessible(page, '«جدول الجلسة»');

      // 1. The composition, then a change of it with its reason.
      const dialog = page.getByRole('alertdialog');
      await composition.getByRole('button', { name: HEARING_DAY.fix }).click();
      await expectAccessible(page, 'the window «تثبيت تشكيلة الهيئة»');
      await dialog.getByLabel(HEARING_DAY.firstMember).selectOption({ label: nameOf('panel.member') });
      await dialog.getByLabel(HEARING_DAY.secondMember).selectOption({ label: nameOf('judge.rapporteur') });
      await dialog.getByLabel(HEARING_DAY.clerk).selectOption({ label: nameOf('clerk.hearing') });
      await expect(dialog.getByLabel(HEARING_DAY.reasonField)).toHaveCount(0);
      await dialog.getByRole('button', { name: HEARING_DAY.confirm }).click();
      await expect(composition).toContainText(nameOf('panel.member'));
      await composition.getByRole('button', { name: HEARING_DAY.fix }).click();
      await dialog.getByLabel(HEARING_DAY.firstMember).selectOption({ label: nameOf('judge.rapporteur') });
      await dialog.getByLabel(HEARING_DAY.secondMember).selectOption({ label: nameOf('panel.member') });
      await dialog.getByLabel(HEARING_DAY.reasonField).fill(REASON);
      await dialog.getByRole('button', { name: HEARING_DAY.confirm }).click();
      await expect(composition).toContainText(REASON);

      // 2. How it is held: said not to stand for anybody's consent.
      const facts = page.getByTestId('hearing-facts');
      await facts.getByRole('button', { name: HEARING_DAY.mode }).click();
      await expect(dialog).toContainText(HEARING_DAY.consent);
      await dialog.getByRole('radio', { name: HEARING_DAY.electronic }).check();
      await dialog.getByRole('button', { name: HEARING_DAY.confirm }).click();
      await expect(facts).toContainText(HEARING_DAY.electronic);
      await page.goto('/court/hearing-roll');
      await expect(page.locator('main section').filter({ hasText: numberOf(LISTED_FILE) }).first()).toContainText(HEARING_DAY.electronic);

      // 3. The public «جدول الجلسات» of that day says it too.
      await page.goto('/hearings');
      const court = page.getByLabel(FORMS.hearings.court);
      await court.selectOption({ label: DEMO_COURTS.firstInstance.name });
      const { number, code, year } = demoCase(LISTED_FILE);
      const answer = await page.request.get('/api/v1/public/case-status', { params: { courtId: await court.inputValue(), number, code, year } });
      const found = (await answer.json()) as { data?: { nextHearingAt?: string | null } };
      if (!found.data?.nextHearingAt) throw new Error(`no hearing of the file: ${String(answer.status())}`);
      await page.getByLabel(FORMS.hearings.date).fill(moroccoDate(found.data.nextHearingAt));
      await page.getByRole('button', { name: FORMS.hearings.submit }).click();
      await expect(page.getByRole('row').filter({ hasText: numberOf(LISTED_FILE) })).toContainText(HEARING_DAY.electronic);

      // 4. «ورقة الجلسة»: no box of the prosecution for a file never referred to it.
      await page.goto(hearing);
      await page.locator(`tr[data-case="${numberOf(LISTED_FILE)}"]`).getByRole('link', { name: HEARING_DAY.sheet }).click();
      await page.waitForURL(/\/hearing-sheet$/);
      await expect(page.getByRole('heading', { level: 1 })).toContainText(HEARING_DAY.sheet);
      await expect(page.getByTestId('sheet-left')).toBeVisible();
      await expect(page.getByTestId('sheet-attendance')).toHaveCount(0);
      await expect(page.getByTestId('sheet-conclusions')).toHaveCount(0);
      await expectAccessible(page, '«ورقة الجلسة»');
      // From the case page too; two separate boxes for a file referred to the prosecution.
      await openHearingOf(page, REFERRED_FILE);
      await page.locator(`tr[data-case="${numberOf(REFERRED_FILE)}"]`).getByRole('rowheader').getByRole('link').first().click();
      await page.waitForURL(/\/cases\/[0-9a-f-]{36}$/);
      await page.getByRole('main').getByRole('link', { name: HEARING_DAY.sheet, exact: true }).click();
      await page.waitForURL(/\/hearing-sheet$/);
      const attendance = page.getByTestId('sheet-attendance');
      await expect(attendance).toContainText(HEARING_DAY.attendance);
      await expect(attendance).toContainText(HEARING_DAY.notRecorded);
      await expect(page.getByTestId('sheet-conclusions')).toContainText(HEARING_DAY.conclusions);
      await expectNoViolation(page, president.mon, '«ورقة الجلسة»');
      const sheet = page.url();

      // 5. The hearing clerk: the roll, no sheet, no reason.
      const clerk = await persona(browser, 'clerk.hearing');
      personas.push(clerk);
      await clerk.page.goto(hearing);
      await expect(clerk.page.getByTestId('composition')).toContainText(nameOf('clerk.hearing'));
      await expect(clerk.page.getByTestId('composition')).not.toContainText(REASON);
      await expect(clerk.page.getByTestId('composition')).not.toContainText(HEARING_DAY.reasonShown);
      await expect(clerk.page.getByRole('link', { name: HEARING_DAY.sheet })).toHaveCount(0);
      await expect(clerk.page.getByRole('button', { name: HEARING_DAY.fix })).toHaveCount(0);
      await expectNoViolation(clerk.page, clerk.mon, '«جدول الجلسة» of the clerk');
      const refused = await clerk.page.goto(sheet);
      expect(refused?.status()).toBe(404);
    } finally {
      for (const p of personas) await p.context.close();
    }
  });
});
