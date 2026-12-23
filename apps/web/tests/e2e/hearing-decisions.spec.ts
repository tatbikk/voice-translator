// Phase 5, lot 5ب: what happens in a hearing, in the browser (desktop project). The president of the first commercial panel
// opens the hearing that sits today (seed-hearing-decisions.ts); its clerk marks the presences of the three files; the
// president adjourns one whose second defendant is absent, reserves one and returns one, then raises the hearing. The counsel
// of the reserved file reads the result on its page, and «تتبع الملف» gives the outcome without a reason. Then (lot 5ج) the
// clerk writes and signs the minutes of the three files, the president signs two and gives one back, counsel reads the signed
// ones, and both sign the register of the hearing. The hearing is opened once: the path runs once on a fresh database.
import { expect, test, type Browser, type BrowserContext, type Locator, type Page } from '@playwright/test';
import { DEMO_CASES, DEMO_COURTS, DEMO_USERS } from '../../src/cli/seed-data/accounts';
import { DEMO_CASE_CONTENT } from '../../src/cli/seed-data/cases';
import { DEMO_HEARING_DECISION_FILES as FILES } from '../../src/cli/seed-data/hearing-decisions';
import { desktopOnly, expectAccessible, expectNoViolation, monitor, passGateUi, secrets, switchUi, useOwnAddress, type Monitor } from '../helpers/e2e';
import { FORMS, HEARING_DAY, HEARING_DECISION as L, HEARING_MINUTES as M } from '../helpers/labels';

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

// What the second path starts from: the hearing raised by the first, and the pages of its files.
let sittingUrl = '';
const caseUrls = new Map<number, string>();

const sectionOf = (page: Page) => page.getByTestId('hearing-minutes');

/** A button of the minutes on the case page; returns its window. */
async function openMinutesAct(page: Page, name: string): Promise<Locator> {
  await sectionOf(page).getByRole('button', { name, exact: true }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toBeVisible();
  return dialog;
}

async function signMinutesOf(page: Page): Promise<void> {
  const dialog = await openMinutesAct(page, M.sign);
  await dialog.getByLabel(L.secret).fill(secrets().seedPassword);
  await confirm(page, dialog);
}

async function saveDraft(page: Page): Promise<void> {
  await sectionOf(page).getByRole('button', { name: M.save, exact: true }).click();
  await expect(sectionOf(page)).toContainText(M.saved);
}

test.describe('the decisions of a hearing and its minutes (Phase 5, lots 5ب and 5ج)', () => {
  test.describe.configure({ mode: 'serial' });

  test('the hearing is opened, attendance marked, three files decided on, and the result read', async ({ browser }) => {
    test.setTimeout(420_000);
    const personas: Persona[] = [];
    try {
      const president = await persona(browser, FILES.president);
      personas.push(president);
      const { page } = president;
      const hearing = await openSitting(page);
      sittingUrl = hearing;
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
      for (const file of [FILES.adjourn, FILES.reserve, FILES.return]) {
        await clerk.page.goto(hearing);
        await rowOf(clerk.page, file).getByRole('link', { name: L.attendance }).click();
        await clerk.page.waitForURL(/\/cases\/[0-9a-f-]{36}#hearing-acts$/);
        caseUrls.set(file, clerk.page.url().replace(/#.*$/, ''));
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

      const urlOf = (file: number) => caseUrls.get(file) ?? '';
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

  test('the minutes are signed by the clerk then the president, read by counsel, and the register signed', async ({ browser }) => {
    test.setTimeout(420_000);
    const personas: Persona[] = [];
    const urlOf = (file: number) => caseUrls.get(file) ?? '';
    try {
      const president = await persona(browser, FILES.president);
      personas.push(president);
      const clerk = await persona(browser, FILES.clerk);
      personas.push(clerk);
      const lawyer = await persona(browser, 'lawyer.defendants');
      personas.push(lawyer);
      const { page } = president;
      const register = page.getByTestId('hearing-register');

      // 1. The register waits for the minutes of the three files.
      await page.goto(sittingUrl);
      await expect(register).toContainText(M.pending);
      await expect(register.getByRole('button')).toHaveCount(0);

      // 2. The clerk reaches the minutes from the row of a file, drafts them with a withdrawal by the plaintiff, and signs.
      await clerk.page.goto(sittingUrl);
      await expect(rowOf(clerk.page, FILES.reserve).getByTestId('row-minutes')).toContainText(M.none);
      await rowOf(clerk.page, FILES.reserve).getByRole('link', { name: M.row, exact: true }).click();
      await clerk.page.waitForURL(/\/cases\/[0-9a-f-]{36}#hearing-minutes$/);
      const section = sectionOf(clerk.page);
      await section.getByLabel(M.proceedings, { exact: true }).fill('حضرت المدعية وصرحت أمام الهيئة بتصريح مفترض لاختبار المسار');
      await section.getByLabel(M.submissions, { exact: true }).fill('أدلت المدعية بوثيقة مفترضة');
      await section.getByRole('button', { name: M.addWithdrawal, exact: true }).click();
      const plaintiff = partiesOf(FILES.reserve)[0]?.name ?? '';
      await section.getByLabel(M.party, { exact: true }).selectOption({ label: `${plaintiff} (${M.plaintiff})` });
      await expectAccessible(clerk.page, 'the draft of the minutes');
      await noSidewaysScroll(clerk.page, 'the draft of the minutes');
      await saveDraft(clerk.page);
      await expect(section.getByTestId('minutes-stage')).toContainText(M.draft);
      // The whole text he signs is before him: his words, the presences and the decision.
      await expect(section.getByTestId('minutes-preview')).toContainText(M.withdrawn);
      await expect(section.getByTestId('minutes-preview')).toContainText(L.reserved);
      await expectAccessible(clerk.page, 'the text the clerk is about to sign');
      // A lawyer of the file knows nothing of a draft.
      await lawyer.page.goto(urlOf(FILES.reserve));
      await expect(sectionOf(lawyer.page)).toHaveCount(0);
      const signing = await openMinutesAct(clerk.page, M.sign);
      await signing.getByLabel(L.secret).fill(secrets().seedPassword);
      await expectAccessible(clerk.page, 'the window «توقيع المحضر»');
      await confirm(clerk.page, signing);
      await expect(section.getByTestId('minutes-stage')).toContainText(M.submitted);
      await expect(section.getByTestId('minutes-record')).toContainText(M.withdrawn);
      await expectAccessible(clerk.page, 'minutes signed by the clerk');
      await noSidewaysScroll(clerk.page, 'minutes signed by the clerk');

      for (const file of [FILES.adjourn, FILES.return]) {
        await clerk.page.goto(urlOf(file));
        await section.getByLabel(M.proceedings, { exact: true }).fill('ما راج مفترض لاختبار المسار');
        await saveDraft(clerk.page);
        await signMinutesOf(clerk.page);
        await expect(section.getByTestId('minutes-stage')).toContainText(M.submitted);
      }
      await expectNoViolation(clerk.page, clerk.mon, 'the minutes of the clerk');

      // 3. The president signs two and gives the third back with a remark.
      for (const file of [FILES.reserve, FILES.adjourn]) {
        await page.goto(urlOf(file));
        if (file === FILES.reserve) {
          await expect(sectionOf(page).getByTestId('minutes-record')).toContainText(M.withdrawn);
          await expectAccessible(page, 'minutes waiting for the president');
          await noSidewaysScroll(page, 'minutes waiting for the president');
        }
        await signMinutesOf(page);
        await expect(sectionOf(page).getByTestId('minutes-stage')).toContainText(M.signed);
      }
      await page.goto(urlOf(FILES.return));
      const back = await openMinutesAct(page, M.giveBack);
      await back.getByLabel(M.remark).fill('ملاحظة مفترضة: يرجى إتمام ما راج');
      await expectAccessible(page, 'the window «إعادة المحضر إلى كاتبه»');
      await confirm(page, back);
      await expect(sectionOf(page)).toHaveCount(0);

      // 4. The clerk reads the remark, completes his text, signs again; nothing is signed while a change is not saved.
      await clerk.page.goto(urlOf(FILES.return));
      await expect(section.getByTestId('minutes-returned')).toContainText('يرجى إتمام ما راج');
      await section.getByLabel(M.proceedings, { exact: true }).fill('ما راج مفترض، متمم بعد الملاحظة');
      await expect(section).toContainText(M.unsaved);
      await expect(section.getByRole('button', { name: M.sign, exact: true })).toHaveCount(0);
      await expectAccessible(clerk.page, 'minutes given back');
      await noSidewaysScroll(clerk.page, 'minutes given back');
      await saveDraft(clerk.page);
      await signMinutesOf(clerk.page);
      await page.goto(urlOf(FILES.return));
      await signMinutesOf(page);
      await expect(sectionOf(page).getByTestId('minutes-stage')).toContainText(M.signed);

      // 5. Counsel reads the signed minutes, with both signatures and nothing to do on them.
      await lawyer.page.goto(urlOf(FILES.reserve));
      const read = sectionOf(lawyer.page);
      await expect(read.getByTestId('minutes-record')).toContainText(M.withdrawn);
      await expect(read.getByTestId('minutes-signatures').getByRole('listitem')).toHaveCount(2);
      await expect(read.getByRole('button')).toHaveCount(0);
      await expectAccessible(lawyer.page, 'signed minutes of counsel');
      await noSidewaysScroll(lawyer.page, 'signed minutes of counsel');
      await expectNoViolation(lawyer.page, lawyer.mon, 'the minutes read by counsel');

      // 6. «سجل الجلسة»: the clerk signs it, then the president.
      await page.goto(sittingUrl);
      await expect(register).toContainText(M.ready);
      await expect(register.getByRole('button')).toHaveCount(0);
      for (const file of [FILES.adjourn, FILES.reserve, FILES.return]) await expect(rowOf(page, file).getByTestId('row-minutes')).toContainText(M.signed);
      for (const signer of [clerk, president]) {
        await signer.page.goto(sittingUrl);
        const card = signer.page.getByTestId('hearing-register');
        await expect(card.locator('tr[data-register-case]')).toHaveCount(3);
        await card.getByRole('button', { name: M.signRegister, exact: true }).click();
        const dialog = signer.page.getByRole('alertdialog');
        await dialog.getByLabel(L.secret).fill(secrets().seedPassword);
        await expectAccessible(signer.page, 'the window «توقيع سجل الجلسة»');
        await confirm(signer.page, dialog);
        await expect(card.locator('tr[data-register-case]')).toHaveCount(3);
        await expect(card.getByRole('button', { name: M.signRegister, exact: true })).toHaveCount(0);
        await expectAccessible(signer.page, '«سجل الجلسة»');
        await noSidewaysScroll(signer.page, '«سجل الجلسة»');
      }
      await expect(register.getByTestId('register-signatures').getByRole('listitem')).toHaveCount(2);
      await expect(register.getByTestId('register-signatures').getByText(M.valid, { exact: true })).toHaveCount(2);
      await expectNoViolation(page, president.mon, 'the register read by the president');
    } finally {
      for (const p of personas) await p.context.close();
    }
  });
});
