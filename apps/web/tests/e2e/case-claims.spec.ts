// Phase 4, lot 4ط: the claims filed in the course of a case, in the browser. On file 1245 the defendant's counsel («الأستاذة
// طاء سين», `lawyer.countering`) files a counter claim, the simulated payment cancelled first, then paid with the filing; the
// plaintiff's counsel («الأستاذ نون جيم», `lawyer.claiming`) finds neither the claim, its amount, its fee nor its payment; the
// rapporteur («القاضي فاء كاف», `judge.rapporteur.eighth`) is told and serves it, and the plaintiff's counsel reads it in
// «الطلبات». The demo files 1246 (filed, not served) and 1247 (served) are read as seeded, and the claims of a draft are stated
// on 1247 at the width of each project, without filing. These accounts are the spec's own (PATH_ACCOUNTS), signed in once each.
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { DEMO_ACCOUNTS, DEMO_CASES, demoEmail } from '../../src/cli/seed-data/accounts';
import { DEMO_CLAIM_FILES as F } from '../../src/cli/seed-data/claims';
import { expectAccessible, expectNoViolation, loginUi, monitor, passGateUi, secrets, useOwnAddress, type Monitor } from '../helpers/e2e';
import { BRIEFS, CASE_CLAIMS as L, EXCHANGE } from '../helpers/labels';

const account = (key: string) => {
  const found = DEMO_ACCOUNTS.find((a) => a.email === demoEmail(key));
  if (!found) throw new Error(`no seeded account ${key}`);
  return found;
};

const numberOf = (n: number) => {
  const demo = DEMO_CASES.find((c) => c.court === 'firstInstance' && c.number === n);
  if (!demo) throw new Error(`no seeded file ${String(n)}`);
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

const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true }).click();

test.describe('the claims filed in the course of a case (Phase 4, lot 4ط)', () => {
  // One login per account: codes are capped per account and quarter of an hour (contract §4.5).
  const personas = new Map<string, Persona>();
  const files = new Map<number, string>();
  const as = async (browser: Browser, key: string): Promise<Persona> => {
    const found = personas.get(key) ?? (await persona(browser, key));
    personas.set(key, found);
    return found;
  };
  /** The file's identifier, read once from the rapporteur's list. */
  const fileId = async (browser: Browser, number: number): Promise<string> => {
    const known = files.get(number);
    if (known) return known;
    const { page } = await as(browser, F.rapporteur);
    await page.goto('/cases');
    await page.locator('main a', { hasText: numberOf(number) }).first().click();
    await page.waitForURL(/\/cases\/[0-9a-f-]{36}$/);
    const id = page.url().split('/').pop() ?? '';
    files.set(number, id);
    return id;
  };
  const open = async (browser: Browser, key: string, number: number): Promise<Page> => {
    const id = await fileId(browser, number);
    const { page } = await as(browser, key);
    await page.goto(`/cases/${id}`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    return page;
  };
  test.afterAll(async () => {
    for (const p of personas.values()) await p.context.close();
    personas.clear();
  });

  test('a counter claim filed with its fee, hidden from the opponent until the rapporteur serves it', async ({ browser }) => {
    test.skip(test.info().project.name !== 'desktop', 'the data are seeded once: desktop project only');
    test.setTimeout(400_000);
    const { seedPassword } = secrets();
    const counsel = await open(browser, F.defendantCounsel, F.toFile);
    await counsel.getByRole('complementary').getByRole('link', { name: BRIEFS.fileBrief, exact: true }).click();
    await counsel.waitForURL(/\/briefs\/new$/);
    await counsel.getByLabel(L.kind, { exact: true }).selectOption({ label: L.kindCounter });
    await counsel.getByRole('button', { name: BRIEFS.startDraft, exact: true }).click();
    await counsel.getByLabel(BRIEFS.text, { exact: true }).fill(L.textLine);
    await counsel.getByRole('button', { name: BRIEFS.saveText, exact: true }).click();
    await expect(counsel.getByRole('status').filter({ hasText: /فقرة مرقمة/ })).toBeVisible();
    await counsel.getByLabel(L.nature, { exact: true }).selectOption({ label: L.damages });
    await counsel.getByLabel(L.amount, { exact: true }).fill('12.500,57');
    await counsel.getByLabel(L.basis, { exact: true }).fill(L.basisText);
    // A claim typed and not saved stops the filing.
    await counsel.getByRole('button', { name: BRIEFS.submit, exact: true }).click();
    await expect(counsel.getByRole('alert').filter({ hasText: /حفظ الطلبات/ })).toBeVisible();
    await expect(counsel.getByRole('alertdialog')).toHaveCount(0);
    await counsel.getByRole('button', { name: L.save, exact: true }).click();
    const fee = counsel.getByTestId('claims-fee');
    await expect(fee).toContainText(L.provisional);
    await expectAccessible(counsel, 'the claims of the draft and their fee');

    // Cancelled: nothing is filed, the draft stays.
    await counsel.getByRole('button', { name: L.payAndFile, exact: true }).click();
    const dialog = counsel.getByRole('alertdialog');
    await expect(dialog.getByRole('radio', { checked: true })).toHaveCount(0);
    await expectAccessible(counsel, 'the window of the payment and the filing');
    const send = async (name: string, status: number) => {
      await dialog.getByRole('radio', { name, exact: true }).check();
      await dialog.getByLabel(EXCHANGE.secret).fill(seedPassword);
      const answer = counsel.waitForResponse((r) => r.url().includes('/actions/case.brief.file') && r.request().method() === 'POST');
      await dialog.getByRole('button', { name: EXCHANGE.ok, exact: true }).click();
      const got = await answer;
      expect(got.status()).toBe(status);
      return got;
    };
    await send(L.cancelled, 402);
    await expect(dialog).toContainText(L.notCompleted);
    // A refused payment is the browser's own console error.
    const mon = personas.get(F.defendantCounsel)?.mon;
    expect(mon?.errors.every((e) => e.includes('402'))).toBe(true);
    mon?.errors.splice(0);
    // Paid: the filing and its payment are one act.
    const filed = (await (await send(L.succeeded, 200)).json()) as { data: { briefId: string; fee: { operationRef: string } } };
    const { briefId, fee: paid } = filed.data;
    await expect(counsel.getByRole('heading', { name: BRIEFS.receipt })).toBeVisible({ timeout: 30_000 });
    await expect(counsel.getByTestId('receipt-fee')).toContainText(paid.operationRef);
    await counsel.getByRole('status').getByRole('link', { name: BRIEFS.back, exact: true }).click();
    await counsel.waitForURL(/\/cases\/[0-9a-f-]{36}$/);
    await tab(counsel, BRIEFS.documentsTab);
    const own = counsel.getByTestId('brief').filter({ hasText: L.kindCounter });
    await expect(own.getByTestId('brief-claims')).toContainText('12.500,57');
    await expect(own.getByTestId('brief-fee')).toContainText(paid.operationRef);
    await expectAccessible(counsel, 'the counter claim among the briefs');
    await expectNoViolation(counsel, mon!, F.defendantCounsel);

    // The opponent finds no trace of it: not in the briefs, the claims, the payments, the route or the notifications.
    const opponent = await open(browser, F.plaintiffCounsel, F.toFile);
    await tab(opponent, BRIEFS.documentsTab);
    await expect(opponent.getByTestId('brief')).toHaveCount(0);
    await tab(opponent, L.claimsTab);
    await expect(opponent.locator(`section[aria-labelledby="${L.counterSection}"]`)).toContainText(L.noClaims);
    await expect(opponent.getByRole('main')).not.toContainText(L.damages);
    await tab(opponent, L.paymentsTab);
    await expect(opponent.getByRole('main')).not.toContainText(L.claimFee);
    await expect(opponent.getByRole('main')).not.toContainText(paid.operationRef);
    const id = await fileId(browser, F.toFile);
    expect((await opponent.request.get(`/api/v1/cases/${id}/briefs/${briefId}`)).status()).toBe(404);
    await opponent.goto('/notifications');
    await expect(opponent.getByRole('main')).not.toContainText(L.claimFiled);

    // The rapporteur is told and serves it.
    const rapporteur = await as(browser, F.rapporteur);
    await rapporteur.page.goto('/notifications');
    await expect(rapporteur.page.getByText(L.claimFiled).first()).toBeVisible();
    const court = await open(browser, F.rapporteur, F.toFile);
    await tab(court, BRIEFS.documentsTab);
    const brief = court.getByTestId('brief').filter({ hasText: L.kindCounter });
    await brief.getByRole('button', { name: EXCHANGE.serve, exact: true }).click();
    const serve = court.getByRole('alertdialog');
    await expect(serve).toContainText(L.kindCounter);
    await serve.getByRole('checkbox').check();
    await serve.getByLabel(EXCHANGE.secret).fill(seedPassword);
    await expectAccessible(court, 'the window of the service');
    await serve.getByRole('button', { name: EXCHANGE.ok, exact: true }).click();
    await expect(court.getByRole('alertdialog')).toHaveCount(0, { timeout: 30_000 });
    await expectNoViolation(court, rapporteur.mon, F.rapporteur);

    await opponent.goto(`/cases/${id}`);
    await tab(opponent, L.claimsTab);
    const counter = opponent.locator(`section[aria-labelledby="${L.counterSection}"]`);
    await expect(counter).toContainText(L.damages);
    await expect(counter).toContainText('12.500,57');
    await expectAccessible(opponent, 'the counter claim among the claims of the file');
  });

  test('the files as seeded, and the claims of a draft at the width of the screen', async ({ browser }) => {
    test.setTimeout(300_000);
    // 1246: filed and paid, not served: the plaintiff's counsel does not find it.
    const unserved = await open(browser, F.plaintiffCounsel, F.filed);
    await tab(unserved, L.claimsTab);
    await expect(unserved.locator(`section[aria-labelledby="${L.counterSection}"]`)).toContainText(L.noClaims);
    // 1247: served: he reads it, and states his additional application.
    const served = await open(browser, F.plaintiffCounsel, F.served);
    await tab(served, L.claimsTab);
    await expect(served.locator(`section[aria-labelledby="${L.counterSection}"]`)).toContainText(L.damages);
    await served.goto(`/cases/${await fileId(browser, F.served)}/briefs/new`);
    const start = served.getByRole('button', { name: BRIEFS.startDraft, exact: true });
    // The draft the first project opened is resumed by the second.
    await expect(start.or(served.getByRole('button', { name: L.save, exact: true }))).toBeVisible();
    if ((await start.count()) > 0) {
      await served.getByLabel(L.kind, { exact: true }).selectOption({ label: L.kindAdditional });
      await start.click();
      await served.getByLabel(L.nature, { exact: true }).selectOption({ label: L.damages });
      await served.getByLabel(L.amount, { exact: true }).fill('3000');
      await served.getByRole('button', { name: L.save, exact: true }).click();
    }
    await expect(served.getByTestId('claims-fee')).toContainText(L.provisional);
    await expect(served.getByRole('button', { name: L.payAndFile, exact: true })).toBeVisible();
    await expectAccessible(served, 'the claims of an additional application');
    expect(await served.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'no horizontal scroll').toBe(true);
    const mon = personas.get(F.plaintiffCounsel)?.mon;
    await expectNoViolation(served, mon!, F.plaintiffCounsel);
  });
});
