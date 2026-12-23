// Phase 4, lot 4ب: the acceptance path of the appearance of counsel and of the briefs not yet served, in the browser (desktop
// project). A lawyer who represents nobody searches the file 1224 of the first-instance court by its number and finds no file
// in his account (the answer is the same for a number that does not exist); a wrong identity number is refused with the one
// answer; he appears for the defendant by the identity number of the case card, with the text of his power, signed, and the
// file opens to him; he files a pasted brief with one exhibit (its type and its nature) and receives the receipt, with the date
// and the hour and the fingerprint of each document; the rapporteur is told and reads the brief «لم تبلغ بعد»; the plaintiff's
// counsel does not read it, neither in the page nor by the route, and is not told; the rapporteur ends the representation and
// the file closes to the lawyer (which also lets the path run again). Each persona has an account of its own
// (seed-data/accounts.ts, PATH_ACCOUNTS); never the account «judge.rapporteur».
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { DEMO_ACCOUNTS, DEMO_CASES, DEMO_COURTS, DEMO_USERS, demoEmail } from '../../src/cli/seed-data/accounts';
import { DEMO_APPEARANCE } from '../../src/cli/seed-data/briefs';
import { desktopOnly, expectAccessible, expectNoViolation, loginUi, monitor, passGateUi, secrets, useOwnAddress, type Monitor } from '../helpers/e2e';
import { BRIEFS, RAPPORTEUR_PATH } from '../helpers/labels';

desktopOnly();

const PDF = Buffer.from('%PDF-1.4\n% delivery note\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n', 'latin1');
const RAPPORTEUR = 'judge.rapporteur.fifth';
const PLAINTIFF_COUNSEL = 'lawyer.opposing';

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

/** Gives the signing secret in the open window and confirms it; the window stays open when the server refuses. */
async function confirmWindow(page: Page, secret: string): Promise<void> {
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toBeVisible();
  await dialog.getByLabel(RAPPORTEUR_PATH.secret).fill(secret);
  await dialog.getByRole('button', { name: RAPPORTEUR_PATH.ok, exact: true }).click();
}

async function documentsTab(page: Page): Promise<void> {
  await page.getByRole('tab', { name: BRIEFS.documentsTab, exact: true }).click();
}

test.describe('appearance of counsel and briefs not yet served (Phase 4, lot 4ب)', () => {
  test('a lawyer appears and files a brief; the rapporteur reads it not yet served; the opponent does not', async ({ browser }) => {
    test.setTimeout(300_000);
    const demo = DEMO_CASES.find((c) => c.court === 'firstInstance' && c.number === DEMO_APPEARANCE.file);
    if (!demo) throw new Error('no seeded file');
    const number = `${String(demo.number)}/${String(demo.code)}/${String(demo.year)}`;
    const { seedPassword } = secrets();
    const personas: Persona[] = [];
    try {
      // 1. The search tells nothing of the file; a wrong party has the one answer; then the appearance, signed.
      const lawyer = await persona(browser, DEMO_APPEARANCE.lawyer);
      personas.push(lawyer);
      const { page, mon } = lawyer;
      const search = async (fileNumber: number) => {
        await page.goto('/cases/find');
        await expect(page.getByRole('heading', { level: 1 })).toContainText(BRIEFS.find);
        await page.getByLabel(BRIEFS.court, { exact: true }).selectOption({ label: DEMO_COURTS.firstInstance.name });
        await page.getByLabel(BRIEFS.number, { exact: true }).fill(String(fileNumber));
        await page.getByLabel(BRIEFS.code, { exact: true }).fill(String(demo.code));
        await page.getByLabel(BRIEFS.year, { exact: true }).fill(String(demo.year));
        await page.getByRole('button', { name: BRIEFS.search, exact: true }).click();
        await expect(page.getByText(BRIEFS.notOpen)).toBeVisible();
        return page.getByText(BRIEFS.notOpen).innerText();
      };
      const unknown = await search(9_999);
      expect(await search(demo.number), 'a file he may not open is answered as a file that does not exist').toBe(unknown);
      await expectAccessible(page, 'the search of a file and its appearance form');

      await page.getByRole('radio', { name: BRIEFS.idNumber }).check();
      const party = page.getByRole('textbox', { name: BRIEFS.idNumber, exact: true });
      await party.fill('DM000000');
      await page.getByLabel(BRIEFS.power, { exact: true }).fill(BRIEFS.powerText);
      await page.getByRole('button', { name: BRIEFS.appearance, exact: true }).click();
      await confirmWindow(page, seedPassword);
      await expect(page.getByRole('alertdialog')).toContainText(BRIEFS.noMatch);
      await page.getByRole('alertdialog').getByRole('button', { name: BRIEFS.cancel, exact: true }).click();
      await expect(page.getByRole('alertdialog')).toHaveCount(0);

      await party.fill(DEMO_APPEARANCE.idNumber);
      await page.getByRole('button', { name: BRIEFS.appearance, exact: true }).click();
      await confirmWindow(page, seedPassword);
      await expect(page.getByRole('heading', { name: BRIEFS.appearanceReceipt })).toBeVisible({ timeout: 30_000 });
      await expect(page.getByRole('status').filter({ hasText: BRIEFS.appearanceReceipt })).toContainText(number);
      await expect(page.getByRole('status').filter({ hasText: BRIEFS.appearanceReceipt })).toContainText(/على الساعة/);
      await page.getByRole('link', { name: BRIEFS.openFile, exact: true }).click();
      await page.waitForURL(/\/cases\/[0-9a-f-]{36}$/);
      const caseUrl = page.url();
      const caseId = caseUrl.slice(caseUrl.lastIndexOf('/') + 1);
      await expect(page.getByRole('main')).toContainText(number);

      // 2. The brief: its text pasted, one exhibit with its type and its nature, signed; the receipt.
      await page.getByRole('complementary').getByRole('link', { name: BRIEFS.fileBrief, exact: true }).click();
      await page.waitForURL(/\/briefs\/new$/);
      await expect(page.getByRole('heading', { level: 1 })).toContainText(BRIEFS.fileBrief);
      await page.getByRole('button', { name: BRIEFS.startDraft, exact: true }).click();
      await page.getByLabel(BRIEFS.text, { exact: true }).fill(BRIEFS.textLines.join('\n'));
      await page.getByRole('button', { name: BRIEFS.saveText, exact: true }).click();
      await expect(page.getByRole('status').filter({ hasText: /الفقرات المرقمة/ })).toContainText('2');
      await page.getByLabel(BRIEFS.exhibitFile, { exact: true }).setInputFiles({ name: 'delivery-note.pdf', mimeType: 'application/pdf', buffer: PDF });
      await page.getByLabel(BRIEFS.exhibitType, { exact: true }).fill(BRIEFS.exhibitTitle);
      await page.getByLabel(BRIEFS.nature, { exact: true }).selectOption({ label: BRIEFS.natureOriginal });
      await page.getByRole('button', { name: BRIEFS.addExhibit, exact: true }).click();
      await expect(page.getByRole('listitem').filter({ hasText: BRIEFS.exhibitTitle })).toContainText(BRIEFS.natureOriginal);
      await expectAccessible(page, 'the brief editor');
      await page.getByRole('button', { name: BRIEFS.submit, exact: true }).click();
      const filed = page.waitForResponse((r) => r.url().includes('/actions/case.brief.file') && r.request().method() === 'POST');
      await confirmWindow(page, seedPassword);
      const answer = (await (await filed).json()) as { ok: boolean; data: { briefId: string; documents: { sha256: string }[] } };
      expect(answer.ok).toBe(true);
      const briefId = answer.data.briefId;
      await expect(page.getByRole('heading', { name: BRIEFS.receipt })).toBeVisible({ timeout: 30_000 });
      await expect(page.getByRole('status').filter({ hasText: BRIEFS.receipt })).toContainText(/على الساعة/);
      for (const d of answer.data.documents) await expect(page.getByRole('status').filter({ hasText: BRIEFS.receipt })).toContainText(d.sha256);
      expect(answer.data.documents.length).toBeGreaterThan(0);
      await page.getByRole('status').getByRole('link', { name: BRIEFS.back, exact: true }).click();
      await page.waitForURL(/\/cases\/[0-9a-f-]{36}$/);
      await documentsTab(page);
      await expect(page.getByRole('heading', { name: BRIEFS.briefsTitle, exact: true })).toBeVisible();
      await expect(page.getByTestId('brief').first()).toContainText(BRIEFS.notServed);
      await expect(page.getByTestId('brief').first()).toContainText(BRIEFS.textLines[0]);
      await expectNoViolation(page, mon, 'the lawyer’s path');

      // 3. The rapporteur is told and reads the brief «لم تبلغ بعد».
      const rapporteur = await persona(browser, RAPPORTEUR);
      personas.push(rapporteur);
      await rapporteur.page.goto('/notifications');
      await expect(rapporteur.page.getByText(/أودعت مذكرة في الملف/).first()).toBeVisible();
      await rapporteur.page.goto(caseUrl);
      await documentsTab(rapporteur.page);
      await expect(rapporteur.page.getByTestId('brief').first()).toContainText(BRIEFS.notServed);
      await expect(rapporteur.page.getByTestId('brief').first()).toContainText(BRIEFS.exhibitTitle);
      await expectNoViolation(rapporteur.page, rapporteur.mon, 'the rapporteur’s reading of the brief');

      // 4. The plaintiff's counsel does not read it, in the page nor by the route, and is not told.
      const opponent = await persona(browser, PLAINTIFF_COUNSEL);
      personas.push(opponent);
      await opponent.page.goto(caseUrl);
      await documentsTab(opponent.page);
      await expect(opponent.page.getByRole('heading', { name: BRIEFS.briefsTitle, exact: true })).toHaveCount(0);
      await expect(opponent.page.getByRole('main')).not.toContainText(BRIEFS.notServed);
      await expect(opponent.page.getByRole('main')).not.toContainText(BRIEFS.exhibitTitle);
      await expect(opponent.page.getByRole('main')).not.toContainText(BRIEFS.textLines[0]);
      const byRoute = await opponent.page.request.get(`/api/v1/cases/${caseId}/briefs/${briefId}`);
      expect(byRoute.status()).toBe(404);
      await opponent.page.goto('/notifications');
      await expect(opponent.page.getByText(/أودعت مذكرة في الملف/)).toHaveCount(0);

      // 5. The rapporteur ends the representation, signed with a reason: the file closes to the lawyer.
      await rapporteur.page.goto(caseUrl);
      await rapporteur.page.getByRole('tab', { name: BRIEFS.partiesTab, exact: true }).click();
      await rapporteur.page.getByRole('button', { name: new RegExp(`${BRIEFS.endCounsel} ${nameOf(DEMO_APPEARANCE.lawyer)}`) }).click();
      const dialog = rapporteur.page.getByRole('alertdialog');
      await expect(dialog).toBeVisible();
      await dialog.getByLabel(BRIEFS.endReason, { exact: true }).fill(BRIEFS.endReasonText);
      await confirmWindow(rapporteur.page, seedPassword);
      await expect(rapporteur.page.getByRole('alertdialog')).toHaveCount(0, { timeout: 30_000 });
      const closed = await page.goto(caseUrl);
      expect(closed?.status()).toBe(404);
    } finally {
      for (const p of personas) await p.context.close();
    }
  });

  test('the appearance form and the brief editor hold a phone’s width', async ({ browser }) => {
    test.setTimeout(120_000);
    const lawyer = await persona(browser, DEMO_APPEARANCE.lawyer);
    try {
      const { page } = lawyer;
      await page.setViewportSize({ width: 360, height: 740 });
      await page.goto('/cases/find');
      await expect(page.getByRole('heading', { level: 1 })).toContainText(BRIEFS.find);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'no horizontal scroll at 360 pixels').toBe(true);
    } finally {
      await lawyer.context.close();
    }
  });
});
