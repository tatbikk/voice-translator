// Phase 5, lot 5ب: what happens in a hearing, in the browser (desktop project). The president of the first commercial panel
// opens the hearing that sits today (seed-hearing-decisions.ts); its clerk marks the presences of the three files; the
// president adjourns one whose second defendant is absent, reserves one and returns one, then raises the hearing. The counsel
// of the reserved file reads the result on its page, and «تتبع الملف» gives the outcome without a reason. The hearing is
// opened once: the path runs once on a fresh database.
import { expect, test, type Browser, type BrowserContext, type Locator, type Page } from '@playwright/test';
import { DEMO_CASES, DEMO_COURTS, DEMO_USERS } from '../../src/cli/seed-data/accounts';
import { DEMO_CASE_CONTENT } from '../../src/cli/seed-data/cases';
import { DEMO_HEARING_DECISION_FILES as FILES } from '../../src/cli/seed-data/hearing-decisions';
import { desktopOnly, expectAccessible, expectNoViolation, monitor, passGateUi, secrets, switchUi, useOwnAddress, type Monitor } from '../helpers/e2e';
import { FORMS, HEARING_DAY, HEARING_DECISION as L } from '../helpers/labels';

desktopOnly();

const PHONE = { width: 390, height: 844 };

const account = (key: string) => {
  const found = DEMO_USERS.find((u) => u.key === key);
  if (!found) throw new Error(`no seeded account ${key}`);
  return found;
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

const partiesOf = (n: number) => {
  const content = DEMO_CASE_CONTENT.find((c) => c.number === n);
  if (!content) throw new Error(`no content of file ${String(n)}`);
  return content.parties;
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
  // By the switcher: the president and the counsel of the demo already log in as often as an account may in the other paths.
  await switchUi(page, account(key));
  return { page, mon, context };
}

async function noSidewaysScroll(page: Page, where: string): Promise<void> {
  const size = page.viewportSize();
  await page.setViewportSize(PHONE);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `no horizontal scroll: ${where}`).toBe(true);
  if (size) await page.setViewportSize(size);
}

/** From «جدول الجلسة» of the court to the roll of the hearing that sits, which lists the file. */
async function openSitting(page: Page): Promise<string> {
  await page.goto('/court/hearing-roll');
  const card = page.locator('main section').filter({ hasText: numberOf(FILES.adjourn) }).first();
  await card.getByRole('link', { name: HEARING_DAY.open }).click();
  await page.waitForURL(/\/court\/hearings\/[0-9a-f-]{36}$/);
  return page.url();
}

const rowOf = (page: Page, file: number) => page.locator(`tr[data-case="${numberOf(file)}"]`);

/** The act opened from the section of the sitting on the case page; returns its window. */
async function openAct(page: Page, name: string): Promise<Locator> {
  await page.getByTestId('hearing-acts').getByRole('button', { name, exact: true }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toBeVisible();
  return dialog;
}

/** Confirms the window and waits for the page to be read again. */
async function confirm(page: Page, dialog: Locator): Promise<void> {
  const loaded = page.waitForEvent('load');
  await dialog.getByRole('button', { name: L.confirm, exact: true }).click();
  await loaded;
}

test.describe('the decisions of a hearing (Phase 5, lot 5ب)', () => {
  test('the hearing is opened, attendance marked, three files decided on, and the result read', async ({ browser }) => {
    test.setTimeout(420_000);
    const personas: Persona[] = [];
    try {
      const president = await persona(browser, FILES.president);
      personas.push(president);
      const { page } = president;
      const hearing = await openSitting(page);
      const facts = page.getByTestId('hearing-facts');

      // 1. «عقد الجلسة».
      await facts.getByRole('button', { name: L.openSession, exact: true }).click();
      await expectAccessible(page, 'the window «عقد الجلسة»');
      await confirm(page, page.getByRole('alertdialog'));
      await expect(facts).toContainText(L.openedAt);
      for (const file of [FILES.adjourn, FILES.reserve, FILES.return]) await expect(rowOf(page, file)).toContainText(L.noResult);
      await expectAccessible(page, '«جدول الجلسة» of a sitting');

      // 2. The clerk marks the presences; the second defendant of the adjourned file is absent.
      const clerk = await persona(browser, FILES.clerk);
      personas.push(clerk);
      const urls = new Map<number, string>();
      for (const file of [FILES.adjourn, FILES.reserve, FILES.return]) {
        await clerk.page.goto(hearing);
        await rowOf(clerk.page, file).getByRole('link', { name: L.attendance }).click();
        await clerk.page.waitForURL(/\/cases\/[0-9a-f-]{36}#hearing-acts$/);
        urls.set(file, clerk.page.url().replace(/#.*$/, ''));
        const dialog = await openAct(clerk.page, L.attendance);
        for (const [index, p] of partiesOf(file).entries()) {
          const absent = file === FILES.adjourn && index === 2;
          const state = absent ? L.absent : file === FILES.adjourn ? L.byCounsel : L.inPerson;
          await dialog.locator(`fieldset[data-party="${p.name}"]`).getByLabel(L.state, { exact: true }).selectOption({ label: state });
        }
        if (file === FILES.adjourn) await expectAccessible(clerk.page, 'the window «تأشير الحضور»');
        await confirm(clerk.page, dialog);
        await expect(clerk.page.getByTestId('hearing-acts')).toContainText(partiesOf(file)[0]?.name ?? '');
      }
      await noSidewaysScroll(clerk.page, 'the presences on the case page');
      await expectNoViolation(clerk.page, clerk.mon, 'the case page of the clerk');

      const urlOf = (file: number) => urls.get(file) ?? '';
      const results = page.getByTestId('hearing-results');
      const signWith = async (dialog: Locator) => dialog.getByLabel(L.secret).fill(secrets().seedPassword);

      // 3. «تأخير»: the absent defendant is summoned by the act.
      await page.goto(urlOf(FILES.adjourn));
      await expectAccessible(page, 'the case page of the president in the sitting');
      let dialog = await openAct(page, L.adjourn);
      await dialog.getByLabel(L.adjournReason).selectOption('ABSENT_DEFENDANT');
      await dialog.getByRole('radio').first().check();
      await expect(dialog.getByTestId('adjourn-calls')).toContainText(L.summoned);
      await signWith(dialog);
      await expectAccessible(page, 'the window «تأخير»');
      await confirm(page, dialog);
      await expect(results).toContainText(L.adjourned);
      await expect(results).toContainText(L.absentDefendant);

      // 4. «حجز للمداولة».
      await page.goto(urlOf(FILES.reserve));
      dialog = await openAct(page, L.reserve);
      await expect(dialog.getByTestId('reserve-obstacles')).toHaveCount(0);
      await dialog.getByRole('radio').first().check();
      await signWith(dialog);
      await expectAccessible(page, 'the window «حجز للمداولة»');
      await confirm(page, dialog);
      await expect(results).toContainText(L.reserved);
      await expect(results).toContainText(L.pronouncement);
      await expectAccessible(page, '«نتائج الجلسات»');
      await noSidewaysScroll(page, '«نتائج الجلسات»');

      // 5. «إرجاع إلى القاضي المقرر».
      await page.goto(urlOf(FILES.return));
      dialog = await openAct(page, L.returnToRapporteur);
      await dialog.getByLabel(L.returnReason).fill('تنقص الملف وثيقة مفترضة لاختبار المسار');
      await signWith(dialog);
      await confirm(page, dialog);
      await expect(results).toContainText(L.returned);

      // 6. «رفع الجلسة», every file decided on.
      await page.goto(hearing);
      await facts.getByRole('button', { name: L.raiseSession, exact: true }).click();
      await confirm(page, page.getByRole('alertdialog'));
      await expect(facts).toContainText(L.raisedAt);
      await expect(rowOf(page, FILES.adjourn)).toContainText(L.adjourned);
      await expect(rowOf(page, FILES.reserve)).toContainText(L.reserved);
      await expect(rowOf(page, FILES.return)).toContainText(L.returned);
      await expectAccessible(page, '«جدول الجلسة» once raised');
      await expectNoViolation(page, president.mon, 'the path of the president');

      // 7. The counsel of the reserved file reads the result on its page, with no act of the sitting.
      const lawyer = await persona(browser, 'lawyer.defendants');
      personas.push(lawyer);
      await lawyer.page.goto(urlOf(FILES.reserve));
      await expect(lawyer.page.getByTestId('hearing-results')).toContainText(L.reserved);
      await expect(lawyer.page.getByTestId('hearing-acts')).toHaveCount(0);
      await expectAccessible(lawyer.page, '«نتائج الجلسات» of counsel');
      await noSidewaysScroll(lawyer.page, '«نتائج الجلسات» of counsel');
      await expectNoViolation(lawyer.page, lawyer.mon, 'the case page of counsel');

      // 8. «تتبع الملف»: the outcome and its date, never the reason.
      const visitorContext = await browser.newContext();
      await useOwnAddress(visitorContext);
      const visitor = await visitorContext.newPage();
      try {
        await passGateUi(visitor, '/track');
        const demo = demoCase(FILES.adjourn);
        await visitor.getByLabel(FORMS.track.court).selectOption({ label: DEMO_COURTS[demo.court].name });
        await visitor.getByLabel(FORMS.track.number).fill(String(demo.number));
        await visitor.getByLabel(FORMS.track.code, { exact: false }).fill(String(demo.code));
        await visitor.getByLabel(FORMS.track.year).fill(String(demo.year));
        await visitor.getByRole('button', { name: FORMS.track.submit }).click();
        await expect(visitor.getByTestId('track-last-hearing')).toContainText(L.adjourned);
        await expect(visitor.locator('main')).toContainText(L.lastHearing);
        await expect(visitor.locator('main')).not.toContainText(L.absentDefendant);
        await expectAccessible(visitor, '«تتبع الملف»');
        await noSidewaysScroll(visitor, '«تتبع الملف»');
      } finally {
        await visitorContext.close();
      }
    } finally {
      for (const p of personas) await p.context.close();
    }
  });
});
