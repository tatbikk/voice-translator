// Phase 3, lot 8: the acceptance path of the model case, in the browser (tests/acceptance/model-case-service.md). The
// plaintiff's lawyer files the model case from the first screen (designating a bailiff of the court's district and
// entering the guarantor's card number); the registry stamps; the president presses «تعيين»; the rapporteur opens the
// file, sets the hearing and orders the summons; the notification office presses «تنفيذ»; the lawyer is served in her
// account; the bailiff accepts and starts both envelopes and files his certificates; the rapporteur draws their effects,
// looks the guarantor's address up and summons him again there; «تنفيذ» again; the bailiff delivers; the rapporteur
// draws «ثبوت التسليم»; the service board shows each party. The whole path is walked in the browser, on the desktop
// project (the phone project's bailiff steps are those of service-office-bailiff.spec.ts and
// service-office-certificate.spec.ts). Each persona has an account of its own (seed-data/accounts.ts, PATH_ACCOUNTS): a
// context per account stays open for the whole test, so that no account asks for more than two codes.
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { DEMO_ACCOUNTS, DEMO_USERS, demoEmail } from '../../src/cli/seed-data/accounts';
import { dialogOf, fileModelCase, incomingArticle } from '../helpers/e2e-filing';
import { desktopOnly, expectAccessible, expectNoViolation, loginUi, monitor, passGateUi, secrets, useOwnAddress, type Monitor } from '../helpers/e2e';
import { ASSIGNMENT, BAILIFF, CERTIFICATE, DEPOSIT, FORMS, OFFICES, MODEL_PATH, PAGE_TITLES, RAPPORTEUR_PATH, RECEIPTS, SERVICE_FAILURE, SERVICE_OFFICE, STATUS_LABELS } from '../helpers/labels';

desktopOnly();

const PDF = Buffer.from('%PDF-1.4\n% bailiff certificate\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n', 'latin1');
const NOTE = MODEL_PATH.note;
const CHANGE_REASON = MODEL_PATH.changeReason;
const BAA = MODEL_PATH.baa;
const JIM = MODEL_PATH.jim;

const account = (key: string) => {
  const found = DEMO_ACCOUNTS.find((a) => a.email === demoEmail(key));
  if (!found) throw new Error(`no seeded account ${key}`);
  return found;
};
const nameOf = (key: string) => DEMO_USERS.find((u) => u.key === key)?.fullName ?? '';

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

/** An entry of the top bar. */
async function navTo(page: Page, name: string): Promise<void> {
  const link = page.getByRole('navigation', { name: ASSIGNMENT.mainNav }).getByRole('link', { name, exact: true });
  if (!(await link.isVisible())) await page.getByRole('button', { name: ASSIGNMENT.menu, exact: true }).click();
  await link.click();
}

/** The whole number, never a longer one that contains it. */
const whole = (number: string) => new RegExp(`(?<!\\d)${number.replaceAll('/', '\\/')}(?!\\d)`);

/** Confirms the open window, its secret given when asked, and waits for the page it reloads. */
async function confirmWindow(page: Page, secret: string | null): Promise<void> {
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toBeVisible();
  if (secret !== null) await dialog.getByLabel(RAPPORTEUR_PATH.secret).fill(secret);
  await dialog.getByRole('button', { name: RAPPORTEUR_PATH.ok, exact: true }).click();
  await expect(page.getByRole('alertdialog'), await dialog.innerText().catch(() => '')).toHaveCount(0, { timeout: 30_000 });
  await page.waitForLoadState('load');
}

async function openAct(page: Page, label: string): Promise<void> {
  await page.getByRole('complementary').getByRole('button', { name: label, exact: true }).click();
  await expect(page.getByRole('alertdialog')).toBeVisible();
}

/** The local date and hour of the given instant, as a «datetime-local» field reads it, at Morocco time. */
function localMinute(at: Date): string {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Africa/Casablanca', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .format(at)
    .replace(' ', 'T');
}

async function servicesTab(page: Page): Promise<string> {
  await page.getByRole('tab', { name: RAPPORTEUR_PATH.servicesTab, exact: true }).click();
  return page.getByRole('tabpanel').innerText();
}

/** «تنفيذ» of the notification office for the file, with the clerk's secret; returns when it is done. */
async function dispatch(page: Page, number: string, secret: string): Promise<void> {
  await navTo(page, SERVICE_OFFICE.office);
  await expect(page.getByRole('heading', { level: 1 })).toContainText(SERVICE_OFFICE.office);
  const ready = page.getByRole('region', { name: SERVICE_OFFICE.ready });
  const entry = ready.getByRole('listitem').filter({ hasText: whole(number) });
  await expect(entry).toBeVisible();
  await entry.getByRole('button', { name: SERVICE_OFFICE.dispatch, exact: true }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toBeVisible();
  await dialog.getByLabel(RAPPORTEUR_PATH.secret).fill(secret);
  await dialog.getByRole('button', { name: RAPPORTEUR_PATH.ok }).click();
  await expect(page.getByRole('alertdialog')).toHaveCount(0, { timeout: 30_000 });
  await page.waitForLoadState('load');
  await expect(page.getByRole('region', { name: SERVICE_OFFICE.ready }).getByRole('listitem').filter({ hasText: whole(number) })).toHaveCount(0);
}

/** The bailiff's box: accepts and starts the envelope of the party, then files the scan of its certificate. */
async function deliver(page: Page, number: string, party: string, secret: string, options: { readonly acceptFirst: boolean }): Promise<string> {
  const card = () => page.getByRole('listitem').filter({ hasText: whole(number) }).filter({ hasText: party });
  const confirm = async () => {
    const dialog = page.getByRole('alertdialog');
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: BAILIFF.confirm, exact: true }).click();
    await expect(page.getByRole('alertdialog')).toHaveCount(0, { timeout: 30_000 });
    await page.waitForLoadState('load');
  };
  await expect(card()).toBeVisible();
  if (options.acceptFirst) {
    await expect(card()).toContainText(BAILIFF.waitingAccept);
    await card().getByRole('button', { name: BAILIFF.accept, exact: true }).click();
    await confirm();
    await card().getByRole('button', { name: BAILIFF.start, exact: true }).click();
    await confirm();
    await expect(card()).toContainText(BAILIFF.inProgress);
  }
  // The rapporteur reads the date of the act at the minute (a «datetime-local» field), and it must lie between the bailiff's
  // acceptance and the filing of the certificate: the certificate is filed once a minute boundary has passed since the acceptance.
  const acceptedMinute = Math.floor(Date.now() / 60_000);
  while (Math.floor(Date.now() / 60_000) <= acceptedMinute) await page.waitForTimeout(2_000);
  const actMinute = localMinute(new Date());
  await card().getByRole('button', { name: CERTIFICATE.open, exact: true }).click();
  const form = card().getByRole('form');
  await expect(form).toBeVisible();
  await form.getByLabel(CERTIFICATE.secret, { exact: true }).fill(secret);
  await form.locator('input[type=file]').setInputFiles({ name: 'certificate.pdf', mimeType: 'application/pdf', buffer: PDF });
  await form.getByLabel(CERTIFICATE.note, { exact: true }).fill(NOTE);
  await form.getByRole('button', { name: CERTIFICATE.sign, exact: true }).click();
  await confirm();
  await expect(card()).toHaveCount(0);
  return actMinute;
}

test.describe('the model case, from the assignment to the proven service of its three parties (Phase 3, lot 8)', () => {
  test('the acceptance path of tests/acceptance/model-case-service.md', async ({ browser }) => {
    test.setTimeout(600_000);
    const { seedPassword } = secrets();
    const personas: Persona[] = [];
    const open = async (key: string) => {
      const p = await persona(browser, key);
      personas.push(p);
      return p;
    };
    try {
      // 1. The plaintiff's lawyer files the model case, designating the bailiff of the court's directory.
      const lawyer = await open('lawyer.service');
      const receipt = await fileModelCase(lawyer.page, { bailiffName: nameOf('bailiff.third') });
      const found = /(\d+)\/8201\/(\d{4})/.exec(receipt);
      expect(found).not.toBeNull();
      const number = found?.[0] ?? '';
      await expectNoViolation(lawyer.page, lawyer.mon, 'the lawyer’s filing');

      // 2. The registry stamps; the file waits for the president.
      const registry = await open('clerk.registration.second');
      await registry.page.goto('/registry');
      await expect(registry.page.getByRole('heading', { level: 1 })).toContainText(PAGE_TITLES.registry);
      const incoming = await incomingArticle(registry.page, number);
      await incoming.getByRole('button', { name: OFFICES.stamp }).click();
      await dialogOf(registry.page).getByRole('button', { name: FORMS.account.confirm }).click();
      await expect(registry.page.getByRole('alertdialog')).toHaveCount(0);
      await expectNoViolation(registry.page, registry.mon, 'the registry');

      // 3. Condition 5: before the president's «تعيين» no judge is set; he presses it, and the file is the judge's.
      const president = await open('president.second');
      await navTo(president.page, ASSIGNMENT.nav);
      await expect(president.page.getByRole('heading', { level: 1 })).toContainText(PAGE_TITLES.assignment);
      // by the article's own name («الملف رقم 1227، …»): another file may name this one among its related files
      const named = (page: Page) => page.getByRole('article', { name: new RegExp(`${String(number.split('/')[0])}،`) });
      const waiting = named(president.page);
      await expect(waiting).toBeVisible();
      const proposed = ((await waiting.locator('dd span.font-semibold').first().textContent()) ?? '').trim();
      expect(proposed.length).toBeGreaterThan(0);
      await expectAccessible(president.page, 'the assignment screen');
      const judgeName = nameOf('judge.rapporteur.fourth');
      if (proposed === judgeName) {
        await waiting.getByRole('button', { name: ASSIGNMENT.confirm, exact: true }).click();
        await confirmWindow(president.page, seedPassword);
      } else {
        // The shared demo database gave the turn to another judge: «تغيير» to the judge of this path, reasoned.
        await waiting.getByRole('button', { name: ASSIGNMENT.other, exact: true }).click();
        const change = president.page.getByRole('alertdialog');
        const wanted = await change.getByLabel(ASSIGNMENT.judge).locator('option', { hasText: judgeName }).first().getAttribute('value');
        await change.getByLabel(ASSIGNMENT.judge).selectOption(wanted ?? '');
        await change.getByLabel(ASSIGNMENT.reason).fill(CHANGE_REASON);
        await confirmWindow(president.page, seedPassword);
      }
      await expect(named(president.page)).toHaveCount(0);
      await expectNoViolation(president.page, president.mon, 'the president’s assignment');

      // 4. The rapporteur finds the file in «ملفات جديدة», opens it, reads the review, sets the hearing, orders the summons.
      const judge = await open('judge.rapporteur.fourth');
      const entry = judge.page.locator('li').filter({ hasText: whole(number) }).filter({ has: judge.page.getByRole('button', { name: RAPPORTEUR_PATH.open }) });
      await expect(entry).toBeVisible();
      await expect(entry).toContainText(RAPPORTEUR_PATH.notOpened);
      await entry.getByRole('button', { name: RAPPORTEUR_PATH.open }).click();
      await judge.page.waitForURL(/\/cases\/[0-9a-f-]{36}$/);
      const caseUrl = judge.page.url();
      await expect(judge.page.getByRole('heading', { name: RAPPORTEUR_PATH.review, exact: true })).toBeVisible();
      await expectAccessible(judge.page, 'the case page, new file');
      await openAct(judge.page, RAPPORTEUR_PATH.hearingSet);
      await expect(judge.page.getByRole('alertdialog').getByText(RAPPORTEUR_PATH.proposed, { exact: true })).toBeVisible();
      await expect(judge.page.getByRole('alertdialog').getByRole('radio', { checked: true })).toHaveCount(1);
      await confirmWindow(judge.page, null);
      await openAct(judge.page, RAPPORTEUR_PATH.summons);
      await confirmWindow(judge.page, seedPassword);
      expect(await servicesTab(judge.page)).toContain(RAPPORTEUR_PATH.ready);
      await expectNoViolation(judge.page, judge.mon, 'the rapporteur’s first acts');

      // 5. «تنفيذ»: the plaintiff's lawyer is served in her account, with the receipt notice.
      const clerk = await open('clerk.notification.third');
      await dispatch(clerk.page, number, seedPassword);
      await expectAccessible(clerk.page, 'the notification office after dispatch');
      await lawyer.page.goto(caseUrl);
      const lawyerBoard = await servicesTab(lawyer.page);
      expect(lawyerBoard).toContain(SERVICE_OFFICE.served);
      expect(lawyerBoard).toContain(DEPOSIT.receiptNotice);
      await lawyer.page.getByRole('tab', { name: DEPOSIT.deadlinesTab, exact: true }).click();
      await expect(lawyer.page.getByRole('tabpanel')).toContainText(DEPOSIT.appearanceLimit);

      // «سجل الوصولات»: the receipts of the file in one place, by file and date, each opening its document.
      await navTo(lawyer.page, RECEIPTS.nav);
      await expect(lawyer.page.getByRole('heading', { level: 1 })).toContainText(PAGE_TITLES.receipts);
      await expect(lawyer.page.locator('main')).toContainText(RECEIPTS.prevails);
      const receiptRows = lawyer.page.getByRole('row').filter({ hasText: whole(number) });
      await expect(receiptRows.filter({ hasText: RECEIPTS.filing })).toHaveCount(1);
      await expect(receiptRows.filter({ hasText: RECEIPTS.payment })).toHaveCount(1);
      // The receipt notice is printed by the worker: it joins the register a moment after «تنفيذ».
      await expect(async () => {
        await lawyer.page.reload();
        await expect(receiptRows.filter({ hasText: RECEIPTS.notice })).toHaveCount(1, { timeout: 2_000 });
      }).toPass({ timeout: 120_000, intervals: [3_000] });
      await expect(receiptRows.first().getByRole('link', { name: RECEIPTS.open })).toBeVisible();
      await expectAccessible(lawyer.page, 'the register of receipts');
      await expectNoViolation(lawyer.page, lawyer.mon, 'the register of receipts');

      // 6. The bailiff files «سلم» for شركة باء and «تعذر التبليغ» for السيد جيم (the effect is the rapporteur's).
      const bailiff = await open('bailiff.third');
      await navTo(bailiff.page, BAILIFF.box);
      await expect(bailiff.page).toHaveURL(/\/bailiff$/);
      await expectAccessible(bailiff.page, 'the box of the bailiff');
      const baaMinute = await deliver(bailiff.page, number, BAA, seedPassword, { acceptFirst: true });
      const jimMinute = await deliver(bailiff.page, number, JIM, seedPassword, { acceptFirst: true });
      await expectNoViolation(bailiff.page, bailiff.mon, 'the bailiff’s certificates');

      // 7. The rapporteur draws each effect.
      await judge.page.goto(caseUrl);
      const certificates = judge.page.getByRole('region', { name: CERTIFICATE.assessTitle });
      await expect(certificates).toBeVisible();
      await expectAccessible(judge.page, 'the certificates to assess');
      const assess = async (party: string, outcome: 'served' | 'failed', minute: string) => {
        const item = judge.page.getByRole('region', { name: CERTIFICATE.assessTitle }).getByRole('listitem').filter({ hasText: party });
        const form = item.getByRole('form');
        await form.getByLabel(MODEL_PATH.assessAt).fill(minute);
        if (outcome === 'failed') await form.getByLabel(MODEL_PATH.assessGround).selectOption({ label: MODEL_PATH.groundMoved });
        await form.getByLabel(RAPPORTEUR_PATH.secret).fill(seedPassword);
        await form.getByRole('button', { name: outcome === 'served' ? MODEL_PATH.assessServed : MODEL_PATH.assessFailed }).click();
        await confirmWindow(judge.page, null);
      };
      await assess(BAA, 'served', baaMinute);
      await judge.page.goto(caseUrl);
      await assess(JIM, 'failed', jimMinute);

      // 8. «الاستعلام عن العنوان»: the national card's address, marked simulated; then «إعادة الاستدعاء» to it.
      await judge.page.goto(caseUrl);
      const failure = judge.page.getByRole('region', { name: SERVICE_FAILURE.title });
      await expect(failure).toBeVisible();
      await expect(failure).toContainText(SERVICE_FAILURE.notYet);
      await failure.getByRole('button', { name: SERVICE_FAILURE.lookup, exact: true }).click();
      const lookupDialog = judge.page.getByRole('alertdialog');
      await expect(lookupDialog).toBeVisible();
      await lookupDialog.getByRole('button', { name: SERVICE_FAILURE.ok, exact: true }).click();
      await expect(judge.page.getByRole('alertdialog')).toHaveCount(0, { timeout: 30_000 });
      await judge.page.waitForLoadState('load');
      await expect(judge.page.getByRole('region', { name: SERVICE_FAILURE.title })).toContainText(SERVICE_FAILURE.found);
      await openAct(judge.page, MODEL_PATH.reissue);
      const reissue = judge.page.getByRole('alertdialog');
      await reissue.getByRole('checkbox', { name: new RegExp(JIM) }).check();
      await confirmWindow(judge.page, seedPassword);
      await expectNoViolation(judge.page, judge.mon, 'the rapporteur’s effects and look-up');

      // 9. «تنفيذ» again; the bailiff delivers the new envelope; the rapporteur draws «ثبوت التسليم».
      await dispatch(clerk.page, number, seedPassword);
      await bailiff.page.goto('/bailiff');
      const againMinute = await deliver(bailiff.page, number, JIM, seedPassword, { acceptFirst: true });
      await judge.page.goto(caseUrl);
      const again = judge.page.getByRole('region', { name: CERTIFICATE.assessTitle }).getByRole('listitem').filter({ hasText: JIM });
      await again.getByRole('form').getByLabel(MODEL_PATH.assessAt).fill(againMinute);
      await again.getByRole('form').getByLabel(RAPPORTEUR_PATH.secret).fill(seedPassword);
      await again.getByRole('form').getByRole('button', { name: MODEL_PATH.assessServed }).click();
      await confirmWindow(judge.page, null);

      // 10. The service board: each party's channel, state and date; the file has left notification.
      for (const page of [judge.page, lawyer.page]) {
        await page.goto(caseUrl);
        const board = await servicesTab(page);
        for (const text of [...MODEL_PATH.boardTexts, SERVICE_OFFICE.served, DEPOSIT.receiptNotice]) expect(board, text).toContain(text);
        for (const party of [MODEL_PATH.plaintiff, BAA, JIM]) expect(board, party).toContain(party);
      }
      await expect(judge.page.locator('main')).toContainText(STATUS_LABELS.IN_PREPARATION ?? '');
      await expect(judge.page.getByRole('region', { name: CERTIFICATE.assessTitle })).toHaveCount(0);
      await expectAccessible(judge.page, 'the service board');
      for (const p of personas) await expectNoViolation(p.page, p.mon, 'the path');
    } finally {
      for (const p of personas) await p.context.close();
    }
  });
});
