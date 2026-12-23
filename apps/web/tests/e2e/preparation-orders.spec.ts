// Phase 4, lot 4ح: the orders of the preparation, in the browser. On 1241 the plaintiff's counsel («الأستاذ لام واو»,
// `lawyer.producing`) asks for a document of the defendant, the rapporteur («القاضي شين راء», `judge.rapporteur.seventh`)
// orders it and the defendant's counsel (`lawyer.ordered`) produces it; a second request names another than the parties,
// whose day of service the rapporteur records. On 1243 the original asked for is answered, then received by the registry
// (`clerk.registration.second`). On 1244 the rapporteur warns the defendant to complete a fee, and the counsel pays after a
// payment that fails; the seeded warning of the plaintiff stays. The data are seeded once (seed-preparation.ts): the paths
// run on the desktop project.
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { DEMO_ACCOUNTS, DEMO_CASES, demoEmail } from '../../src/cli/seed-data/accounts';
import { DEMO_PREPARATION_FILES as F } from '../../src/cli/seed-data/preparation';
import { expectAccessible, expectNoViolation, loginUi, monitor, passGateUi, secrets, useOwnAddress, type Monitor } from '../helpers/e2e';
import { PREPARATION as L } from '../helpers/labels';

const REGISTRY = 'clerk.registration.second';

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

/** Confirms the open window, the secret typed when it asks one, and waits for the answer. */
async function confirm(page: Page, code: string, { upload = false, status = 200 } = {}): Promise<void> {
  const dialog = page.getByRole('alertdialog');
  const secret = dialog.getByLabel(L.secret);
  if ((await secret.count()) > 0) await secret.fill(secrets().seedPassword);
  const path = `/${upload ? 'uploads' : 'actions'}/${code}`;
  const answer = page.waitForResponse((r) => new URL(r.url()).pathname.endsWith(path) && r.request().method() === 'POST');
  await dialog.getByRole('button', { name: L.ok, exact: true }).click();
  expect((await answer).status(), code).toBe(status);
  if (status === 200) await expect(dialog).toHaveCount(0, { timeout: 30_000 });
}

const PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [] /Count 0 >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n');

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Casablanca' }).format(new Date());

test.describe('the orders of the preparation (Phase 4, lot 4ح)', () => {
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
  const noViolation = async (...keys: string[]) => {
    for (const key of keys) {
      const p = personas.get(key);
      if (p) await expectNoViolation(p.page, p.mon, key);
    }
  };
  test.beforeEach(() => {
    test.skip(test.info().project.name !== 'desktop', 'desktop project only');
  });
  test.afterAll(async () => {
    for (const p of personas.values()) await p.context.close();
    personas.clear();
  });

  test('a document asked for, ordered and produced; an order to another than the parties', async ({ browser }) => {
    test.setTimeout(400_000);
    const counsel = await open(browser, F.plaintiffCounsel, F.requested);
    const request = async (third: boolean) => {
      await counsel.getByTestId('case.production.request').click();
      const dialog = counsel.getByRole('alertdialog');
      await expect(dialog.getByRole('radio', { checked: true })).toHaveCount(0);
      await expect(dialog.locator('input[type="password"]')).toHaveCount(0);
      if (third) {
        await dialog.getByRole('radio', { name: L.holderThird }).check();
        await dialog.getByLabel(L.thirdName).fill(L.bank);
        await dialog.getByLabel(L.thirdAddress).fill(L.bankAddress);
      } else {
        await dialog.getByRole('radio', { name: L.holderParty }).check();
        await dialog.getByRole('group', { name: L.holderPartyGroup }).getByRole('radio').check();
      }
      await dialog.getByLabel(L.documentKind).fill(third ? L.thirdKind : L.askedKind);
      await expectAccessible(counsel, 'the window of the request');
      await confirm(counsel, 'case.production.request');
      await expect(counsel.getByTestId('production-request').filter({ hasText: third ? L.thirdKind : L.askedKind })).toContainText(L.pending);
    };
    await request(false);

    // The holder is not told before the order.
    const ordered = await open(browser, F.defendantCounsel, F.requested);
    await expect(ordered.getByTestId('preparation-orders')).toHaveCount(0);

    await request(true);
    const court = await open(browser, F.rapporteur, F.requested);
    const order = async (kind: string) => {
      await court.getByTestId('production-request').filter({ hasText: kind }).getByRole('button', { name: L.produceFromRequest, exact: true }).click();
      await court.getByRole('alertdialog').getByLabel(L.days).fill('10');
      await expectAccessible(court, 'the window of the order');
      await confirm(court, 'case.order.produce-document');
    };
    await order(L.askedKind);
    const given = court.getByTestId('order-DOCUMENT').filter({ hasText: L.askedKind });
    await expect(given).toContainText(L.awaited);
    await order(L.thirdKind);
    const toThird = court.getByTestId('order-DOCUMENT').filter({ hasText: L.thirdKind });
    await expect(toThird).toContainText(L.toServe);
    await toThird.getByTestId(/^case\.production\.record-third-service:/).click();
    await court.getByRole('alertdialog').getByLabel(L.servedOn).fill(today());
    await confirm(court, 'case.production.record-third-service');
    await expect(toThird).toContainText(L.awaited);

    await ordered.reload();
    const own = ordered.getByTestId('order-DOCUMENT').filter({ hasText: L.askedKind });
    // Another's order is not shown to the party.
    await expect(ordered.getByTestId('order-DOCUMENT').filter({ hasText: L.thirdKind })).toHaveCount(0);
    await own.getByTestId(/^case\.production\.file:/).click();
    const upload = ordered.getByRole('alertdialog');
    await upload.locator('input[type="file"]').setInputFiles({ name: 'contract.pdf', mimeType: 'application/pdf', buffer: PDF });
    await upload.getByRole('radio', { name: L.nature }).check();
    await expectAccessible(ordered, 'the window of the document produced');
    await confirm(ordered, 'case.production.file', { upload: true });
    await expect(own).toContainText(L.produced);
    await expectAccessible(ordered, 'the orders of the party ordered');
    await noViolation(F.plaintiffCounsel, F.defendantCounsel, F.rapporteur);
  });

  test('an original asked for, answered and received by the registry', async ({ browser }) => {
    test.setTimeout(300_000);
    const counsel = await open(browser, F.plaintiffCounsel, F.original);
    const asked = counsel.getByTestId('order-ORIGINAL');
    await asked.getByTestId(/^case\.original\.answer:/).click();
    const answer = counsel.getByRole('alertdialog');
    await expect(answer.locator('input[type="password"]')).toHaveCount(0);
    await answer.getByRole('radio', { name: L.mode }).check();
    await answer.getByLabel(L.on).fill(today());
    await expectAccessible(counsel, 'the window of the answer');
    await confirm(counsel, 'case.original.answer');
    await expect(asked.getByTestId('order-answer')).toContainText(L.mode);

    const registry = await open(browser, REGISTRY, F.original);
    const received = registry.getByTestId('order-ORIGINAL');
    await received.getByTestId(/^case\.original\.receive:/).click();
    await registry.getByRole('alertdialog').getByLabel(L.location).fill(L.place);
    await confirm(registry, 'case.original.receive');
    await expect(received).toContainText(L.received);
    await expect(received).toContainText(L.place);
    await expectAccessible(registry, 'the original received');
    await noViolation(F.plaintiffCounsel, REGISTRY);
  });

  test('a fee warned, a payment that fails, then paid', async ({ browser }) => {
    test.setTimeout(300_000);
    const court = await open(browser, F.rapporteur, F.warned);
    await court.getByTestId('case.order.complete-fee').click();
    const warn = court.getByRole('alertdialog');
    // The defendant, the second party: the seeded warning is on the plaintiff.
    await warn.getByRole('radio').nth(1).check();
    await warn.getByLabel(L.amount).fill('125,50');
    await warn.getByLabel(L.feeReason).fill(L.warning);
    await warn.getByLabel(L.days).fill('8');
    await expectAccessible(court, 'the window of the warning');
    await confirm(court, 'case.order.complete-fee');
    await expect(court.getByTestId('order-FEE').filter({ hasText: L.warning })).toContainText('125,50');

    const counsel = await open(browser, F.defendantCounsel, F.warned);
    const own = counsel.getByTestId('order-FEE');
    await expect(own).toHaveCount(1);
    await own.getByTestId(/^case\.fee\.complete:/).click();
    const pay = counsel.getByRole('alertdialog');
    await expect(pay.getByRole('radio', { checked: true })).toHaveCount(0);
    await pay.getByRole('radio', { name: L.failed }).check();
    await expectAccessible(counsel, 'the window of the payment');
    await confirm(counsel, 'case.fee.complete', { status: 402 });
    await expect(pay).toContainText(L.notCompleted);
    // A refused payment is the browser's own console error.
    const mon = personas.get(F.defendantCounsel)?.mon;
    expect(mon?.errors.every((e) => e.includes('402'))).toBe(true);
    mon?.errors.splice(0);
    await pay.getByRole('radio', { name: L.succeeded }).check();
    await confirm(counsel, 'case.fee.complete');
    await expect(own).toContainText(L.paid);
    await expectAccessible(counsel, 'the fee completed');
    await noViolation(F.rapporteur, F.defendantCounsel);
  });
});
