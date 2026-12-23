// Phase 8, lot 8ب, «المذكرة التركيبية» in the browser (desktop and phone). The administrator adds the key of the hosted model,
// which this spec stands for with a small server on localhost (as ai-settings.spec.ts does), assigns it to the summary, runs
// the measurement, judges each output and activates the function in the demo court of first instance. The rapporteur of file
// 1800 asks a summary, edits one entry, then asks another and rejects it. The administrator deactivates the function and the
// request is offered no more; the key is deleted. Each run takes its own model name, so that a report of an earlier run does
// not stand for it.
import { randomBytes } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { expect, test, type Browser, type Locator, type Page } from '@playwright/test';
import { DEMO_ACCOUNTS, DEMO_CASES, DEMO_COURTS, demoEmail } from '../../src/cli/seed-data/accounts';
import { DEMO_SUMMARY } from '../../src/cli/seed-data/ai-summary';
import { goodSummary } from '../helpers/ai-summary';
import type { SentRequest } from '../helpers/ai-transport';
import { expectAccessible, expectNoViolation, loginUi, monitor, openFromCases, passGateUi, reauthUi, useOwnAddress, type Monitor } from '../helpers/e2e';
import { AI_SETTINGS, AI_SUMMARY, PAGE_TITLES } from '../helpers/labels';

const PORT = 3199;
const SETTINGS = '/admin/ai-settings';
const ITEMS = 8;

const key = `e2e-${randomBytes(24).toString('hex')}`;
let stub: Server;
let model = 'stub-model';

test.beforeAll(async () => {
  stub = createServer((request, response) => {
    const answer = (status: number, body: unknown) => {
      response.writeHead(status, { 'content-type': 'application/json' });
      response.end(JSON.stringify(body));
    };
    let raw = '';
    request.setEncoding('utf8');
    request.on('data', (chunk: string) => (raw += chunk));
    request.on('end', () => {
      if (request.headers.authorization !== `Bearer ${key}`) {
        answer(401, { error: { message: 'refused' } });
      } else if (request.method === 'GET' && request.url === '/v1/models') {
        answer(200, { data: [{ id: model }] });
      } else if (request.method === 'POST' && request.url === '/v1/chat/completions') {
        const content = goodSummary({ body: JSON.parse(raw) as Record<string, unknown> } as SentRequest);
        answer(200, { choices: [{ message: { role: 'assistant', content }, finish_reason: 'stop' }], usage: { prompt_tokens: 11, completion_tokens: 7 } });
      } else {
        answer(404, {});
      }
    });
  });
  await new Promise<void>((resolve, reject) => {
    stub.once('error', reject);
    stub.listen(PORT, resolve);
  });
});

test.afterAll(async () => {
  await new Promise((resolve) => stub.close(resolve));
});

async function signedIn(browser: Browser, account: string): Promise<{ page: Page; mon: Monitor; close: () => Promise<void> }> {
  const email = demoEmail(account);
  const found = DEMO_ACCOUNTS.find((a) => a.email === email);
  if (!found) throw new Error(`no seeded account ${email}`);
  const context = await browser.newContext();
  await useOwnAddress(context);
  const page = await context.newPage();
  const mon = await monitor(context, page);
  await passGateUi(page, '/login');
  await loginUi(page, found);
  return { page, mon, close: () => context.close() };
}

/** The button of an act, then «تأكيد» in its window. */
async function act(page: Page, scope: Locator, name: string): Promise<void> {
  await scope.getByRole('button', { name, exact: true }).click();
  const dialog = page.getByRole('alertdialog');
  await dialog.getByRole('button', { name: AI_SETTINGS.confirm, exact: true }).click();
  await expect(dialog).toBeHidden();
}

/** Waits for the page an act reloads. */
async function actAndReload(page: Page, scope: Locator, name: string): Promise<void> {
  const loaded = page.waitForEvent('load');
  await act(page, scope, name);
  await loaded;
}

const noHorizontalScroll = async (page: Page, where: string) => {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `horizontal scroll on ${where}`).toBeLessThanOrEqual(0);
};

test('the administrator measures and activates the summary, the rapporteur asks, edits and rejects (Phase 8, lot 8ب)', async ({ browser }) => {
  test.setTimeout(300_000);
  test.skip(Boolean(process.env.E2E_BASE_URL), 'needs the stand-in of the hosted model beside the server');
  const tag = randomBytes(3).toString('hex');
  model = `stub-model-${tag}`;
  const label = `مفتاح الملخص ${tag}`;
  const court = DEMO_COURTS.firstInstance.name;
  const demo = DEMO_CASES.find((c) => c.court === 'firstInstance' && c.number === DEMO_SUMMARY.file);
  if (!demo) throw new Error('the file of the summary is not seeded');
  const number = `${String(demo.number)}/${String(demo.code)}/${String(demo.year)}`;

  const admin = await signedIn(browser, 'system-admin.second');
  let judge: Awaited<ReturnType<typeof signedIn>> | undefined;
  try {
    const { page } = admin;
    const main = page.locator('main');
    const activation = page.getByTestId('ai-activation-SUMMARY');
    const card = page.getByTestId('ai-key').filter({ hasText: label });

    // The key and the assignment, after the identity is checked again.
    await reauthUi(page);
    await page.goto(SETTINGS);
    await page.getByLabel(AI_SETTINGS.provider, { exact: true }).selectOption({ label: AI_SETTINGS.hosted });
    await page.getByLabel(AI_SETTINGS.label, { exact: true }).fill(label);
    await page.getByLabel(AI_SETTINGS.key, { exact: true }).fill(key);
    await act(page, main, AI_SETTINGS.add);
    await expect(card).toContainText(`••••${key.slice(-4)}`);
    await page.getByLabel(AI_SETTINGS.function, { exact: true }).selectOption('SUMMARY');
    await page.getByLabel(AI_SETTINGS.firstKey, { exact: true }).selectOption({ label: `${label} (${AI_SETTINGS.hosted})` });
    await page.getByLabel(AI_SETTINGS.firstModel, { exact: true }).fill(model);
    await actAndReload(page, main, AI_SETTINGS.assign);

    // The measurement: run what is left, then judge each output.
    await act(page, activation.getByTestId('measure-rank-0'), AI_SUMMARY.measure);
    await page.waitForURL(/\/admin\/ai-measurements\/[0-9a-f-]{36}$/);
    await expect(page.getByRole('heading', { level: 1 })).toContainText(PAGE_TITLES.adminAiMeasurement);
    const items = page.getByTestId('measure-item');
    await expect(items).toHaveCount(ITEMS);
    await act(page, main, AI_SUMMARY.runAll);
    await expect(page.getByRole('status').filter({ hasText: AI_SUMMARY.finished })).toBeVisible({ timeout: 60_000 });
    await noHorizontalScroll(page, 'the report');
    await expectAccessible(page, '«تقرير القياس»');
    const verdicts = page.getByRole('button', { name: AI_SUMMARY.accepted, exact: true });
    await expect(verdicts).toHaveCount(ITEMS);
    for (let left = ITEMS; left > 0; left -= 1) {
      await act(page, items.nth(ITEMS - left), AI_SUMMARY.accepted);
      await expect(verdicts).toHaveCount(left - 1);
    }
    await expect(page.getByTestId('measure-totals')).toContainText(AI_SUMMARY.whole);
    await expectNoViolation(page, admin.mon, 'the measurement');

    await page.goto(SETTINGS);
    await expect(activation).toContainText(AI_SUMMARY.current);
    await activation.getByLabel(AI_SUMMARY.court, { exact: true }).selectOption({ label: court });
    await actAndReload(page, activation, AI_SUMMARY.activate);
    await expect(activation).toContainText(court);
    await noHorizontalScroll(page, 'the settings');
    await expectAccessible(page, '«إعدادات الذكاء الاصطناعي» with its reports');

    // The rapporteur asks, edits an entry, asks again and rejects.
    judge = await signedIn(browser, DEMO_SUMMARY.rapporteur);
    const desk = judge.page;
    await openFromCases(desk, number);
    await desk.getByRole('link', { name: PAGE_TITLES.synthesis, exact: true }).click();
    await expect(desk.getByRole('heading', { level: 1 })).toContainText(PAGE_TITLES.synthesis);
    const synthesisUrl = desk.url();
    const proposals = desk.getByTestId('ai-proposal');
    // The other project of the run may have left a proposal of this file.
    const before = await proposals.count();
    const request = desk.getByRole('button', { name: AI_SUMMARY.request, exact: true });
    await request.click();
    await expect(proposals).toHaveCount(before + 1, { timeout: 60_000 });
    const newest = proposals.first();
    await expect(newest).toContainText(AI_SUMMARY.suggestion);
    await expect(newest).toContainText(AI_SUMMARY.paragraph);
    await expect(newest).toContainText(DEMO_SUMMARY.application[0]);
    await noHorizontalScroll(desk, 'the synthesis');
    await expectAccessible(desk, '«المذكرة التركيبية», proposal');

    const words = `تعديل القاضي ${tag}`;
    await newest.getByRole('button', { name: AI_SUMMARY.edit, exact: true }).click();
    await newest.getByRole('textbox').first().fill(words);
    await noHorizontalScroll(desk, 'the edit of a proposal');
    await newest.getByRole('button', { name: AI_SUMMARY.saveEdit, exact: true }).click();
    await expect(newest).toContainText(AI_SUMMARY.synthesisLabel);
    await expect(newest).toContainText(words);
    await expect(newest).not.toContainText(AI_SUMMARY.suggestion);

    await request.click();
    await expect(proposals).toHaveCount(before + 2, { timeout: 60_000 });
    await expect(newest).toContainText(AI_SUMMARY.suggestion);
    await act(desk, newest, AI_SUMMARY.reject);
    await expect(proposals).toHaveCount(before + 1);
    await expectAccessible(desk, '«المذكرة التركيبية», after a rejection');
    // The window opened after the page was refreshed keeps to the policy of the first load (F8-05).
    await expectNoViolation(desk, judge.mon, 'the synthesis');

    // Deactivated: the request is offered no more, and the file is read as before.
    await reauthUi(page);
    await page.goto(SETTINGS);
    await actAndReload(page, activation, AI_SUMMARY.deactivate);
    await desk.goto(synthesisUrl);
    await expect(request).toBeDisabled();
    await expect(desk.locator('main')).toContainText(AI_SUMMARY.inactive);
    await expectNoViolation(desk, judge.mon, 'the synthesis, deactivated');
    await noHorizontalScroll(desk, 'the synthesis, deactivated');

    await card.getByText(AI_SETTINGS.manage).click();
    await actAndReload(page, card, AI_SETTINGS.delete);
    await expect(card).toHaveCount(0);
    await expectNoViolation(page, admin.mon, 'the settings');
  } finally {
    await judge?.close();
    await admin.close();
  }
});
