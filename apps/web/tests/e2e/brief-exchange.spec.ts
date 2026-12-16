// Phase 4, lot 4ج: the exchange of briefs, in the browser (desktop project). The rapporteur of the file 1225 («القاضي ياء ضاد»,
// `judge.rapporteur.fifth`; never the account `judge.rapporteur`) reads the brief of the defendant «لم تبلغ بعد» and serves it to
// the plaintiff, signed: the filing party is not offered, the party served in an account is marked; the file's timeline of the
// exchange says «بلغت». The plaintiff's counsel then reads the brief and was told by a legal notice. The rapporteur grants a reply
// limit, which the timeline shows with the month counter (art. 104), and «اعتبار القضية جاهزة» is not offered while it runs. On the
// file 1226, whose brief was served and whose reply limit has run out, he declares the case ready by a hearing of the panel: the
// file becomes «جاهز», no reason is asked since no brief remains unserved, and the act is no longer offered. The data are seeded
// once (seed-briefs.ts): the path runs once on a fresh database.
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { DEMO_ACCOUNTS, DEMO_CASES, demoEmail } from '../../src/cli/seed-data/accounts';
import { DEMO_BRIEF, DEMO_EXCHANGE } from '../../src/cli/seed-data/briefs';
import { desktopOnly, expectAccessible, expectNoViolation, loginUi, monitor, passGateUi, secrets, useOwnAddress, type Monitor } from '../helpers/e2e';
import { BRIEFS, EXCHANGE } from '../helpers/labels';

desktopOnly();

const RAPPORTEUR = 'judge.rapporteur.fifth';
const PLAINTIFF_COUNSEL = 'lawyer.plaintiff';

const account = (key: string) => {
  const found = DEMO_ACCOUNTS.find((a) => a.email === demoEmail(key));
  if (!found) throw new Error(`no seeded account ${key}`);
  return found;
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

const numberOf = (n: number) => {
  const demo = DEMO_CASES.find((c) => c.court === 'firstInstance' && c.number === n);
  if (!demo) throw new Error(`no seeded file ${String(n)}`);
  return `${String(demo.number)}/${String(demo.code)}/${String(demo.year)}`;
};

/** Opens the file of the number from the list of the persona's files; returns its address. */
async function openFile(page: Page, number: string): Promise<string> {
  await page.goto('/cases');
  await page.locator('a', { hasText: number }).first().click();
  await page.waitForURL(/\/cases\/[0-9a-f-]{36}$/);
  return page.url();
}

async function confirmWindow(page: Page, secret: string): Promise<void> {
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toBeVisible();
  await dialog.getByLabel(EXCHANGE.secret).fill(secret);
  await dialog.getByRole('button', { name: EXCHANGE.ok, exact: true }).click();
}

const documentsTab = (page: Page) => page.getByRole('tab', { name: BRIEFS.documentsTab, exact: true }).click();

test.describe('exchange of briefs (Phase 4, lot 4ج)', () => {
  test('the rapporteur serves a brief, grants a reply limit, and declares a ready case', async ({ browser }) => {
    test.setTimeout(300_000);
    const { seedPassword } = secrets();
    const personas: Persona[] = [];
    try {
      // 1. «تبليغ المذكرة» on the brief of 1225: the filer is not offered; the plaintiff, served in an account, is marked.
      const rapporteur = await persona(browser, RAPPORTEUR);
      personas.push(rapporteur);
      const { page } = rapporteur;
      const number = numberOf(DEMO_BRIEF.file);
      const caseUrl = await openFile(page, number);
      await documentsTab(page);
      await expect(page.getByTestId('exchange-timeline')).toContainText(EXCHANGE.timeline);
      await expect(page.getByTestId('exchange-brief').first()).toContainText(EXCHANGE.notServed);
      await expect(page.getByTestId('exchange-limits')).toHaveCount(0);
      await expect(page.getByTestId('exchange-month')).toContainText(EXCHANGE.monthRunning);
      await expectNoViolation(page, rapporteur.mon, 'the exchange timeline before service');
      await page.getByTestId('brief').first().getByRole('button', { name: EXCHANGE.serve, exact: true }).click();
      const dialog = page.getByRole('alertdialog');
      await expect(dialog).toBeVisible();
      await expect(dialog.getByLabel(new RegExp(EXCHANGE.defendant)), 'the party that filed is not offered').toHaveCount(0);
      const plaintiff = dialog.getByLabel(new RegExp(EXCHANGE.plaintiff));
      await expect(dialog).toContainText(EXCHANGE.electronic);
      await expectAccessible(page, 'the window «تبليغ المذكرة»');
      // Nobody ticked: said in the window, nothing sent.
      await dialog.getByLabel(EXCHANGE.secret).fill(seedPassword);
      await dialog.getByRole('button', { name: EXCHANGE.ok, exact: true }).click();
      await expect(dialog).toContainText(/اختر طرفا واحدا على الأقل/);
      await plaintiff.check();
      const served = page.waitForResponse((r) => r.url().includes('/actions/case.brief.serve') && r.request().method() === 'POST');
      await dialog.getByRole('button', { name: EXCHANGE.ok, exact: true }).click();
      const answer = (await (await served).json()) as { ok: boolean; data: { envelopes: { served: boolean }[] } };
      expect(answer.ok).toBe(true);
      expect(answer.data.envelopes.length).toBe(1);
      await expect(page.getByRole('alertdialog')).toHaveCount(0, { timeout: 30_000 });
      await documentsTab(page);
      await expect(page.getByTestId('exchange-brief').first()).toContainText(EXCHANGE.served);
      await expect(page.getByTestId('exchange-brief').first()).not.toContainText(EXCHANGE.notServed);
      await expect(page.getByTestId('brief').first().getByRole('button', { name: EXCHANGE.serve, exact: true })).toHaveCount(0);

      // 2. The plaintiff's counsel reads the brief and was told by a legal notice.
      const counsel = await persona(browser, PLAINTIFF_COUNSEL);
      personas.push(counsel);
      await counsel.page.goto(caseUrl);
      await documentsTab(counsel.page);
      await expect(counsel.page.getByRole('heading', { name: BRIEFS.briefsTitle, exact: true })).toBeVisible();
      await expect(counsel.page.getByTestId('brief').first()).toContainText(DEMO_BRIEF.paragraphs[0]);
      await expect(counsel.page.getByTestId('exchange-brief').first()).toContainText(EXCHANGE.served);
      await expectNoViolation(counsel.page, counsel.mon, 'the plaintiff’s counsel reads the served brief');
      await counsel.page.goto('/notifications');
      await expect(counsel.page.getByText(EXCHANGE.legalNotice).first()).toBeVisible();

      // 3. «منح أجل للتعقيب» to the plaintiff: the limit runs in the timeline, beside the month counter; the case is not ready yet.
      await page.goto(caseUrl);
      await expect(page.getByRole('complementary').getByRole('button', { name: EXCHANGE.declareReady, exact: true })).toHaveCount(0);
      await page.getByRole('complementary').getByRole('button', { name: EXCHANGE.reply, exact: true }).click();
      const replyDialog = page.getByRole('alertdialog');
      await expect(replyDialog).toBeVisible();
      await replyDialog.getByLabel(new RegExp(EXCHANGE.plaintiff)).check();
      await replyDialog.getByLabel(EXCHANGE.days, { exact: true }).fill('5');
      await confirmWindow(page, seedPassword);
      await expect(page.getByRole('alertdialog')).toHaveCount(0, { timeout: 30_000 });
      await documentsTab(page);
      await expect(page.getByTestId('exchange-limits')).toContainText(EXCHANGE.plaintiff);
      await expect(page.getByTestId('exchange-month')).toContainText(EXCHANGE.monthRunning);
      await expect(page.getByRole('complementary').getByRole('button', { name: EXCHANGE.declareReady, exact: true })).toHaveCount(0);

      // 4. File 1226: its reply limit has run out; «اعتبار القضية جاهزة» by a hearing of the panel, with no reason to give.
      const readyUrl = await openFile(page, numberOf(DEMO_EXCHANGE.file));
      await documentsTab(page);
      await expect(page.getByTestId('exchange-brief').first()).toContainText(EXCHANGE.served);
      await expect(page.getByTestId('exchange-limits')).toContainText(EXCHANGE.plaintiff);
      await page.getByRole('complementary').getByRole('button', { name: EXCHANGE.declareReady, exact: true }).click();
      const readyDialog = page.getByRole('alertdialog');
      await expect(readyDialog).toBeVisible();
      await expect(readyDialog).toContainText(EXCHANGE.current);
      await expect(readyDialog.getByLabel(EXCHANGE.reasonUnserved)).toHaveCount(0);
      await expectAccessible(page, 'the window «اعتبار القضية جاهزة»');
      await readyDialog.getByRole('radio').first().check();
      const ready = page.waitForResponse((r) => r.url().includes('/actions/case.declare-ready') && r.request().method() === 'POST');
      await confirmWindow(page, seedPassword);
      expect(((await (await ready).json()) as { ok: boolean }).ok).toBe(true);
      await expect(page.getByRole('alertdialog')).toHaveCount(0, { timeout: 30_000 });
      await page.goto(readyUrl);
      await expect(page.getByRole('main')).toContainText(EXCHANGE.readyState);
      await expect(page.getByRole('complementary').getByRole('button', { name: EXCHANGE.declareReady, exact: true })).toHaveCount(0);
      await expectNoViolation(page, rapporteur.mon, 'the rapporteur’s path of the exchange');
    } finally {
      for (const p of personas) await p.context.close();
    }
  });
});
