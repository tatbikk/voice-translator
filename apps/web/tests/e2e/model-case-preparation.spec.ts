// Phase 4, lot 4ل: the acceptance path of the model case in the browser (tests/acceptance/model-case-preparation.md), condensed
// to its essential screens, on the desktop project. On file 1252 («في التجهيز», the defendants without counsel) the counsel of
// the defendants appears for شركة باء, files his reply with its exhibit and the plea, then the counter claim with its fee; the
// plaintiff's counsel finds nothing until the rapporteur serves; the plea is confirmed, the prosecution reads and concludes,
// the judgment is entered; a reply time is granted and met; the registry files the defence's second brief on paper; the
// expertise is ordered, deposited, accepted and served, the meeting summoned. No browser can make the platform's time pass:
// the end of the path is walked on file 1253, the same case after its expertise (conclusions, the leave and the payment of the
// expert's fees, «اعتبار القضية جاهزة», a brief filed after it). The whole path through the API, with the platform clock, is
// tests/integration/model-case-preparation.test.ts. Each actor has an account of its own (seed-data/model-case.ts).
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { DEMO_ACCOUNTS, DEMO_CASES, DEMO_COURTS, demoEmail } from '../../src/cli/seed-data/accounts';
import { DEMO_MODEL_CASE as F } from '../../src/cli/seed-data/model-case';
import { desktopOnly, expectAccessible, expectNoViolation, loginUi, monitor, openFromCases, passGateUi, secrets, useOwnAddress, type Monitor } from '../helpers/e2e';
import { BRIEFS, CASE_CLAIMS, EXCHANGE, EXPERT, INCIDENTS, INVESTIGATION, MODEL_PREPARATION as L, PROSECUTION } from '../helpers/labels';
import { pdfBytes } from '../helpers/samples';

desktopOnly();

const account = (key: string) => {
  const found = DEMO_ACCOUNTS.find((a) => a.email === demoEmail(key));
  if (!found) throw new Error(`no seeded account ${key}`);
  return found;
};
const fileOf = (n: number) => {
  const demo = DEMO_CASES.find((c) => c.court === 'firstInstance' && c.number === n);
  if (!demo) throw new Error(`no seeded file ${String(n)}`);
  return demo;
};
const numberOf = (n: number) => {
  const demo = fileOf(n);
  return `${String(demo.number)}/${String(demo.code)}/${String(demo.year)}`;
};
const PDF = () => Buffer.from(pdfBytes('model-case'));
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Casablanca' }).format(new Date());
const dayFromNow = (days: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Casablanca' }).format(new Date(Date.now() + days * 86_400_000));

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

/** The window open: its secret typed when it asks one, confirmed, the act's answer expected. */
async function confirm(page: Page, path: string, status = 200): Promise<void> {
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toBeVisible();
  const secret = dialog.getByLabel(EXCHANGE.secret);
  if ((await secret.count()) > 0) await secret.fill(secrets().seedPassword);
  const answer = page.waitForResponse((r) => r.url().includes(path) && r.request().method() === 'POST');
  await dialog.getByRole('button', { name: EXCHANGE.ok, exact: true }).click();
  expect((await answer).status(), path).toBe(status);
  if (status === 200) await expect(page.getByRole('alertdialog')).toHaveCount(0, { timeout: 30_000 });
}
const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true }).click();
const actButton = (page: Page, name: string) => page.getByRole('complementary').getByRole('button', { name, exact: true });

interface BriefSpec {
  readonly kind: string;
  readonly text: string;
  readonly party?: string;
  readonly exhibit?: string;
}
/** «إيداع مذكرة» from the file's page: the draft, its text, its exhibit, signed; leaves the file's page open. */
async function fileBrief(page: Page, spec: BriefSpec): Promise<void> {
  await page.getByRole('complementary').getByRole('link', { name: BRIEFS.fileBrief, exact: true }).click();
  await page.waitForURL(/\/briefs\/new$/);
  const party = page.getByLabel(L.party, { exact: true });
  if (spec.party && (await party.count()) > 0) {
    const value = await party.locator('option', { hasText: spec.party }).first().getAttribute('value');
    await party.selectOption(value ?? '');
  }
  await page.getByLabel(L.kind, { exact: true }).selectOption({ label: spec.kind });
  await page.getByRole('button', { name: BRIEFS.startDraft, exact: true }).click();
  await page.getByLabel(BRIEFS.text, { exact: true }).fill(spec.text);
  await page.getByRole('button', { name: BRIEFS.saveText, exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: /الفقرات المرقمة/ })).toBeVisible();
  if (spec.exhibit) {
    await page.getByLabel(BRIEFS.exhibitFile, { exact: true }).setInputFiles({ name: 'exhibit.pdf', mimeType: 'application/pdf', buffer: PDF() });
    await page.getByLabel(BRIEFS.exhibitType, { exact: true }).fill(spec.exhibit);
    await page.getByLabel(BRIEFS.nature, { exact: true }).selectOption({ label: BRIEFS.natureOriginal });
    await page.getByRole('button', { name: BRIEFS.addExhibit, exact: true }).click();
    await expect(page.getByRole('listitem').filter({ hasText: spec.exhibit })).toBeVisible();
  }
}
async function submitBrief(page: Page): Promise<void> {
  await page.getByRole('button', { name: BRIEFS.submit, exact: true }).click();
  await confirm(page, '/actions/case.brief.file');
  await expect(page.getByRole('heading', { name: BRIEFS.receipt })).toBeVisible({ timeout: 30_000 });
  await page.getByRole('status').getByRole('link', { name: BRIEFS.back, exact: true }).click();
  await page.waitForURL(/\/cases\/[0-9a-f-]{36}$/);
}

/** «تبليغ المذكرة» of the brief not served that holds the text, to the party ticked. */
async function serveBrief(page: Page, text: string, party: string): Promise<void> {
  await tab(page, BRIEFS.documentsTab);
  const brief = page.getByTestId('brief').filter({ hasText: text });
  await brief.getByRole('button', { name: EXCHANGE.serve, exact: true }).click();
  await page.getByRole('alertdialog').getByLabel(new RegExp(party)).check();
  await confirm(page, '/actions/case.brief.serve');
}

test.describe('the model case, from the appearance of the defendants’ counsel to a case ready (Phase 4, lot 4ل)', () => {
  test.describe.configure({ mode: 'serial' });
  // One login per account: codes are capped per account and quarter of an hour (contract §4.5).
  const personas = new Map<string, Persona>();
  const as = async (browser: Browser, key: string): Promise<Persona> => {
    const found = personas.get(key) ?? (await persona(browser, key));
    personas.set(key, found);
    return found;
  };
  let first = '';
  const open = async (browser: Browser, key: string): Promise<Page> => {
    const { page } = await as(browser, key);
    await page.goto(first);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    return page;
  };
  test.afterAll(async () => {
    for (const p of personas.values()) await p.context.close();
    personas.clear();
  });

  test('a–b. counsel appears, files the reply with the plea and the counter claim; the plaintiff finds nothing', async ({ browser }) => {
    test.setTimeout(360_000);
    const demo = fileOf(F.appearance);
    const counsel = await as(browser, F.defendantsCounsel);
    const { page } = counsel;
    await page.goto('/cases/find');
    await page.getByLabel(BRIEFS.court, { exact: true }).selectOption({ label: DEMO_COURTS.firstInstance.name });
    await page.getByLabel(BRIEFS.number, { exact: true }).fill(String(demo.number));
    await page.getByLabel(BRIEFS.code, { exact: true }).fill(String(demo.code));
    await page.getByLabel(BRIEFS.year, { exact: true }).fill(String(demo.year));
    await page.getByRole('button', { name: BRIEFS.search, exact: true }).click();
    await page.getByRole('radio', { name: BRIEFS.idNumber }).check();
    await page.getByRole('textbox', { name: BRIEFS.idNumber, exact: true }).fill(F.companyNumber);
    await page.getByLabel(BRIEFS.power, { exact: true }).fill(BRIEFS.powerText);
    await page.getByRole('button', { name: BRIEFS.appearance, exact: true }).click();
    await confirm(page, '/api/v1/appearances');
    await expect(page.getByRole('heading', { name: BRIEFS.appearanceReceipt })).toBeVisible({ timeout: 30_000 });
    await page.getByRole('link', { name: BRIEFS.openFile, exact: true }).click();
    await page.waitForURL(/\/cases\/[0-9a-f-]{36}$/);
    first = page.url();

    await fileBrief(page, { kind: L.reply, text: L.pleaLines.join('\n'), party: L.company, exhibit: BRIEFS.exhibitTitle });
    await submitBrief(page);

    // The counter claim is a brief of its own, its fee paid with its filing.
    await page.getByRole('complementary').getByRole('link', { name: BRIEFS.fileBrief, exact: true }).click();
    await page.waitForURL(/\/briefs\/new$/);
    await page.getByLabel(L.kind, { exact: true }).selectOption({ label: L.counter });
    await page.getByRole('button', { name: BRIEFS.startDraft, exact: true }).click();
    await page.getByLabel(BRIEFS.text, { exact: true }).fill(CASE_CLAIMS.textLine);
    await page.getByRole('button', { name: BRIEFS.saveText, exact: true }).click();
    await expect(page.getByRole('status').filter({ hasText: /الفقرات المرقمة/ })).toBeVisible();
    await page.getByLabel(CASE_CLAIMS.nature, { exact: true }).selectOption({ label: CASE_CLAIMS.damages });
    await page.getByLabel(CASE_CLAIMS.amount, { exact: true }).fill('60000');
    await page.getByLabel(CASE_CLAIMS.basis, { exact: true }).fill(L.claimBasis);
    await page.getByRole('button', { name: CASE_CLAIMS.save, exact: true }).click();
    await expect(page.getByTestId('claims-fee')).toContainText(CASE_CLAIMS.provisional);
    await page.getByRole('button', { name: CASE_CLAIMS.payAndFile, exact: true }).click();
    await page.getByRole('alertdialog').getByRole('radio', { name: CASE_CLAIMS.succeeded, exact: true }).check();
    await confirm(page, '/actions/case.brief.file');
    await expect(page.getByTestId('receipt-fee')).toBeVisible({ timeout: 30_000 });
    await expectAccessible(page, 'the receipt of the counter claim');

    const plaintiff = await open(browser, F.plaintiffCounsel);
    await tab(plaintiff, BRIEFS.documentsTab);
    await expect(plaintiff.getByTestId('brief')).toHaveCount(0);
    await tab(plaintiff, CASE_CLAIMS.claimsTab);
    await expect(plaintiff.getByRole('main')).not.toContainText(L.claimBasis);
    await expectNoViolation(plaintiff, (await as(browser, F.plaintiffCounsel)).mon, 'the plaintiff before the service');
    await expectNoViolation(page, counsel.mon, 'the counsel of the defendants');
  });

  test('c–e. not ready yet; the rapporteur serves; the plea, the prosecution and the judgment', async ({ browser }) => {
    test.setTimeout(360_000);
    const court = await open(browser, F.rapporteur);
    await expect(actButton(court, EXCHANGE.declareReady)).toHaveCount(0);
    await serveBrief(court, L.pleaLines[0], L.plaintiff);
    await serveBrief(court, CASE_CLAIMS.textLine, L.plaintiff);

    const plaintiff = await open(browser, F.plaintiffCounsel);
    await tab(plaintiff, BRIEFS.documentsTab);
    await expect(plaintiff.getByTestId('brief')).toHaveCount(2);
    await expect(plaintiff.getByTestId('brief').filter({ hasText: L.pleaLines[0] })).toBeVisible();

    await court.getByTestId('case.incompetence.confirm').click();
    await court.getByRole('alertdialog').getByRole('radio', { name: new RegExp(L.reply) }).check();
    await confirm(court, '/actions/case.incompetence.confirm');
    await expect(court.getByTestId('incompetence-panel')).toContainText(PROSECUTION.awaitingJudgment);

    const prosecutor = await open(browser, F.prosecutor);
    await prosecutor.getByTestId('case.prosecution.receive').click();
    await confirm(prosecutor, '/actions/case.prosecution.receive');
    await prosecutor.getByTestId('case.prosecution.request-time').click();
    await prosecutor.getByRole('alertdialog').locator('input[type="number"]').fill('10');
    await confirm(prosecutor, '/actions/case.prosecution.request-time');
    await court.reload();
    await court.getByTestId('case.prosecution.grant-time').click();
    await court.getByRole('alertdialog').locator('input[type="number"]').fill('10');
    await confirm(court, '/actions/case.prosecution.grant-time');
    await prosecutor.reload();
    await prosecutor.getByRole('button', { name: PROSECUTION.conclusionsAct, exact: true }).click();
    await prosecutor.getByRole('alertdialog').locator('input[type="file"]').setInputFiles({ name: 'conclusions.pdf', mimeType: 'application/pdf', buffer: PDF() });
    await confirm(prosecutor, '/uploads/case.prosecution.conclusions');

    await court.reload();
    await expect(court.getByTestId('presentation-panel').getByTestId('conclusions')).toHaveCount(1);
    await court.getByTestId('case.incompetence.record-judgment').click();
    const judgment = court.getByRole('alertdialog');
    await judgment.locator('input[type="date"]').fill(today());
    await judgment.getByRole('radio', { name: PROSECUTION.competent, exact: true }).check();
    await judgment.getByLabel(PROSECUTION.operativeField, { exact: true }).fill(PROSECUTION.operative);
    await confirm(court, '/actions/case.incompetence.record-judgment');
    await expect(court.getByTestId('incompetence-judgment')).toContainText(PROSECUTION.operative);
    await expectAccessible(court, 'the track judged');
    for (const key of [F.rapporteur, F.prosecutor]) await expectNoViolation((await as(browser, key)).page, (await as(browser, key)).mon, key);
  });

  test('f. a reply time, the plaintiff’s rejoinder, and the defence’s second brief filed on paper', async ({ browser }) => {
    test.setTimeout(360_000);
    const court = await open(browser, F.rapporteur);
    await actButton(court, EXCHANGE.reply).click();
    const reply = court.getByRole('alertdialog');
    await reply.getByLabel(new RegExp(L.plaintiff)).check();
    await reply.getByLabel(EXCHANGE.days, { exact: true }).fill('15');
    await confirm(court, '/actions/case.order.reply-deadline');
    await tab(court, BRIEFS.documentsTab);
    await expect(court.getByTestId('exchange-limits')).toContainText(L.plaintiff);

    const plaintiff = await open(browser, F.plaintiffCounsel);
    await fileBrief(plaintiff, { kind: L.rejoinder, text: L.plaintiffLines });
    await submitBrief(plaintiff);
    await court.reload();
    await serveBrief(court, L.plaintiffLines, L.company);

    const registry = await open(browser, F.registryClerk);
    await registry.getByRole('complementary').getByRole('link', { name: L.paperFile, exact: true }).click();
    await registry.waitForURL(/\/briefs\/new$/);
    const party = registry.getByLabel(L.party, { exact: true });
    await party.selectOption((await party.locator('option', { hasText: L.company }).first().getAttribute('value')) ?? '');
    await registry.getByLabel(L.kind, { exact: true }).selectOption({ label: L.rejoinder });
    await registry.getByRole('button', { name: BRIEFS.startDraft, exact: true }).click();
    await registry.getByLabel(L.scan, { exact: true }).setInputFiles({ name: 'scan.pdf', mimeType: 'application/pdf', buffer: PDF() });
    await expect(registry.getByRole('status').filter({ hasText: 'scan.pdf' })).toBeVisible();
    await registry.getByLabel(L.originalLocation, { exact: true }).fill(L.location);
    await registry.getByRole('button', { name: L.paperSubmit, exact: true }).click();
    await confirm(registry, '/actions/case.brief.file-paper');
    await expect(registry.getByRole('heading', { name: BRIEFS.receipt })).toBeVisible({ timeout: 30_000 });
    await expectNoViolation(registry, (await as(browser, F.registryClerk)).mon, 'the registry');

    await court.reload();
    await tab(court, BRIEFS.documentsTab);
    const paper = court.getByTestId('brief').filter({ hasText: L.paperMark });
    await paper.getByRole('button', { name: EXCHANGE.serve, exact: true }).click();
    await court.getByRole('alertdialog').getByLabel(new RegExp(L.plaintiff)).check();
    await confirm(court, '/actions/case.brief.serve');
    await plaintiff.reload();
    await tab(plaintiff, BRIEFS.documentsTab);
    await expect(plaintiff.getByTestId('brief').filter({ hasText: L.paperMark })).toBeVisible();
  });

  test('g. the expertise: ordered, deposited, accepted, served on the expert, the meeting summoned', async ({ browser }) => {
    test.setTimeout(360_000);
    const court = await open(browser, F.rapporteur);
    await court.getByTestId('investigation-register').getByRole('button', { name: INVESTIGATION.order, exact: true }).click();
    const order = court.getByRole('alertdialog');
    await order.getByLabel(INVESTIGATION.kindField).selectOption({ label: INVESTIGATION.kindExpertise });
    const requestedBy = order.getByLabel(INVESTIGATION.requestedBy, { exact: true });
    await requestedBy.selectOption((await requestedBy.locator('option', { hasText: L.plaintiff }).first().getAttribute('value')) ?? '');
    await order.getByLabel(INVESTIGATION.point).fill(L.points);
    await order.getByLabel(L.expert, { exact: true }).check();
    await order.getByLabel(INVESTIGATION.amount).fill(L.amount);
    // From the table of 2026-12-24.1 on, the order states the days of the deposit (IR-22): the whole of the ceiling here.
    const days = order.getByLabel(INVESTIGATION.depositDays);
    if ((await days.count()) > 0) await days.fill('15');
    await confirm(court, '/actions/case.investigation.order');

    const plaintiff = await open(browser, F.plaintiffCounsel);
    const deposit = plaintiff.getByTestId('investigation-deposit');
    await deposit.getByRole('button', { name: INVESTIGATION.depositSucceed, exact: true }).click();
    await expect(deposit.getByTestId('investigation-receipt')).toContainText(INVESTIGATION.receipt);

    const bench = (await as(browser, F.expert)).page;
    const openMission = async () => {
      await bench.goto('/expert');
      await bench.getByRole('link', { name: new RegExp(numberOf(F.appearance)) }).click();
      await bench.waitForURL(/\/expert\/[0-9a-f-]{36}$/);
    };
    await openMission();
    await bench.getByRole('button', { name: L.accept, exact: true }).click();
    await bench.getByRole('alertdialog').getByRole('checkbox', { name: L.declaration }).check();
    await confirm(bench, '/actions/case.expert.accept');

    await court.reload();
    await court.getByRole('button', { name: EXPERT.transmit, exact: true }).click();
    const transmit = court.getByRole('alertdialog');
    await transmit.getByRole('checkbox').first().check();
    await transmit.getByLabel(EXPERT.days).fill('45');
    await confirm(court, '/actions/case.expert.transmit-mission');

    await openMission();
    await expect(bench.getByTestId('mission-points')).toContainText(L.points);
    const link = bench.getByTestId('mission-documents').getByRole('link', { name: EXPERT.download }).first();
    expect((await (await as(browser, F.expert)).context.request.get((await link.getAttribute('href')) ?? '')).status()).toBe(200);
    await bench.getByRole('button', { name: EXPERT.summon, exact: true }).click();
    const summons = bench.getByRole('alertdialog');
    await summons.getByLabel(EXPERT.date).fill(dayFromNow(3));
    await summons.getByLabel(EXPERT.time).fill('10:00');
    await summons.getByLabel(EXPERT.place, { exact: true }).fill(EXPERT.placeText);
    await confirm(bench, '/actions/case.expert.summon-parties', 409);
    await expect(summons).toContainText(EXPERT.tooShort);
    // The refused request logs a console error of its own: the monitor of the expert is not read after it.
    await summons.getByLabel(EXPERT.date).fill(dayFromNow(30));
    await confirm(bench, '/actions/case.expert.summon-parties');
    await expect(bench.getByTestId('expert-session')).toContainText(EXPERT.placeText);
    await expectNoViolation(court, (await as(browser, F.rapporteur)).mon, 'the rapporteur after the expertise');
  });

  test('h–k. file 1253, the same case after its expertise: conclusions, the fees paid once, «اعتبار القضية جاهزة»', async ({ browser }) => {
    test.setTimeout(360_000);
    const openSecond = async (key: string): Promise<Page> => {
      const { page } = await as(browser, key);
      await openFromCases(page, numberOf(F.afterExpertise));
      return page;
    };
    const counsel = await openSecond(F.defendantsCounsel);
    const url = counsel.url();
    await fileBrief(counsel, { kind: L.postExpertise, text: L.conclusions, party: L.company });
    await submitBrief(counsel);

    const court = await openSecond(F.rapporteur);
    await serveBrief(court, L.conclusions, L.plaintiff);
    await court.getByTestId('case.expert.authorize-payment').click();
    await confirm(court, '/actions/case.expert.authorize-payment');
    await expect(court.getByTestId('investigation-fees')).toContainText(INCIDENTS.authorized);

    const cashier = await as(browser, F.cashier);
    await cashier.page.goto(url);
    await cashier.page.getByTestId('case.expert.pay-fees').click();
    await confirm(cashier.page, '/actions/case.expert.pay-fees');
    await expect(cashier.page.getByTestId('fees-paid')).toContainText(INCIDENTS.paid);
    await expect(cashier.page.getByTestId('case.expert.pay-fees')).toHaveCount(0);

    await court.goto(url);
    await actButton(court, EXCHANGE.declareReady).click();
    await court.getByRole('alertdialog').getByRole('radio').first().check();
    await confirm(court, '/actions/case.declare-ready');
    await court.goto(url);
    await expect(court.getByRole('main')).toContainText(EXCHANGE.readyState);
    await expect(actButton(court, EXCHANGE.declareReady)).toHaveCount(0);

    await counsel.goto(url);
    await fileBrief(counsel, { kind: L.postExpertise, text: L.late, party: L.company });
    await submitBrief(counsel);
    await court.goto(url);
    await tab(court, BRIEFS.documentsTab);
    await expect(court.getByRole('tabpanel')).toContainText(EXCHANGE.afterReady);
    await expectAccessible(court, 'the case ready');
    for (const [key, p] of [[F.rapporteur, court], [F.cashier, cashier.page], [F.defendantsCounsel, counsel]] as const) await expectNoViolation(p, (await as(browser, key)).mon, key);
  });
});

// The lot's path has one counsel for both defendants («تنصب شركة باء والسيد جيم محاميا», study, station 5). Kept apart so
// that its failure skips no step of the path above.
test.describe('the same counsel appears for the guarantor (Phase 4, lot 4ل)', () => {
  test('counsel of شركة باء, who has the file open, appears for السيد جيم too', async ({ browser }) => {
    test.setTimeout(180_000);
    const demo = fileOf(F.appearance);
    const counsel = await persona(browser, F.defendantsCounsel);
    try {
      const { page } = counsel;
      await page.goto('/cases/find');
      await page.getByLabel(BRIEFS.court, { exact: true }).selectOption({ label: DEMO_COURTS.firstInstance.name });
      await page.getByLabel(BRIEFS.number, { exact: true }).fill(String(demo.number));
      await page.getByLabel(BRIEFS.code, { exact: true }).fill(String(demo.code));
      await page.getByLabel(BRIEFS.year, { exact: true }).fill(String(demo.year));
      await page.getByRole('button', { name: BRIEFS.search, exact: true }).click();
      await page.getByRole('radio', { name: BRIEFS.idNumber }).check();
      await page.getByRole('textbox', { name: BRIEFS.idNumber, exact: true }).fill(F.guarantorNumber);
      await page.getByLabel(BRIEFS.power, { exact: true }).fill(BRIEFS.powerText);
      await page.getByRole('button', { name: BRIEFS.appearance, exact: true }).click();
      await confirm(page, '/api/v1/appearances');
      await expect(page.getByRole('heading', { name: BRIEFS.appearanceReceipt })).toBeVisible({ timeout: 30_000 });
    } finally {
      await counsel.context.close();
    }
  });
});
