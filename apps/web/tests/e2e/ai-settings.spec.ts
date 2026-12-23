// Phase 8, lot 8أ, «إعدادات الذكاء الاصطناعي» in the browser (desktop and phone). The administrator adds the key of the hosted
// model, which this spec stands for with a small server on localhost (AI_HOSTED_BASE_URL in scripts/e2e-server.mjs), tests its
// connection, assigns a model to one function, runs «تجربة», sees the fallback to the next model when the first key is refused,
// disables a key and deletes both. The key is never in the content of the page. The addresses, keys and labels of a run are its
// own, and each project takes its own function.
import { randomBytes } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { DEMO_ACCOUNTS, demoEmail } from '../../src/cli/seed-data/accounts';
import { expectAccessible, loginUi, monitor, passGateUi, secrets, useOwnAddress } from '../helpers/e2e';
import { AI_SETTINGS, FORMS, PAGE_TITLES } from '../helpers/labels';

const PORT = 3199;
const MODEL = 'stub-model';
const PAGE = '/admin/ai-settings';

/** A template that passes the automatic check on the paragraphs of the trial's fixed document. */
const ANSWER = JSON.stringify({
  parties: [
    { name: 'شركة ألف للتوريدات', paragraph: 2 },
    { name: 'شركة باء للصناعة', paragraph: 3 },
  ],
  amount: { text: '486.000 درهم', paragraph: 6 },
  summary: [{ text: 'تطلب المدعية أداء ثمن بضاعة سلمتها.', paragraph: 4 }],
});

const goodKey = `e2e-${randomBytes(24).toString('hex')}`;
const wrongKey = `e2e-${randomBytes(24).toString('hex')}`;
/** What the stand-in received: whether each generation carried the good key. */
const generations: boolean[] = [];
let stub: Server;

test.beforeAll(async () => {
  stub = createServer((request, response) => {
    const good = request.headers.authorization === `Bearer ${goodKey}`;
    const answer = (status: number, body: unknown) => {
      response.writeHead(status, { 'content-type': 'application/json' });
      response.end(JSON.stringify(body));
    };
    request.resume();
    request.on('end', () => {
      if (request.method === 'POST' && request.url === '/v1/chat/completions') generations.push(good);
      if (!good) answer(401, { error: { message: 'refused' } });
      else if (request.method === 'GET' && request.url === '/v1/models') answer(200, { data: [{ id: MODEL }] });
      else if (request.method === 'POST' && request.url === '/v1/chat/completions')
        answer(200, { choices: [{ message: { role: 'assistant', content: ANSWER }, finish_reason: 'stop' }], usage: { prompt_tokens: 11, completion_tokens: 7 } });
      else answer(404, {});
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

test('the administrator adds a key, tests it, assigns a model, tries it, then disables and deletes it (Phase 8, lot 8أ)', async ({ page, context }, info) => {
  test.setTimeout(240_000);
  test.skip(Boolean(process.env.E2E_BASE_URL), 'needs the stand-in of the hosted model beside the server');
  const phone = info.project.name === 'phone';
  // The second administrator on both projects: the first is near its five codes in fifteen minutes (helpers/e2e.ts).
  const email = demoEmail('system-admin.second');
  const admin = DEMO_ACCOUNTS.find((a) => a.email === email);
  if (!admin) throw new Error(`no seeded account ${email}`);
  const code = phone ? 'TRANSLATION' : 'SUMMARY';
  const tag = randomBytes(3).toString('hex');
  const first = `المفتاح الأول ${tag}`;
  const second = `المفتاح الثاني ${tag}`;

  const mon = await monitor(context, page);
  await useOwnAddress(context);
  await passGateUi(page, '/login');
  await loginUi(page, admin);
  await page.goto(PAGE);
  await expect(page.getByRole('heading', { level: 1 })).toContainText(PAGE_TITLES.adminAiSettings);

  const main = page.locator('main');
  const card = (label: string) => page.getByTestId('ai-key').filter({ hasText: label });
  const noKeyInPage = async () => {
    const content = await page.content();
    expect(content.includes(goodKey)).toBe(false);
    expect(content.includes(wrongKey)).toBe(false);
  };
  const addKey = async (label: string, key: string) => {
    await page.getByLabel(AI_SETTINGS.provider, { exact: true }).selectOption({ label: AI_SETTINGS.hosted });
    await page.getByLabel(AI_SETTINGS.label, { exact: true }).fill(label);
    await page.getByLabel(AI_SETTINGS.key, { exact: true }).fill(key);
    await act(page, main, AI_SETTINGS.add);
  };

  // The first change asks for the password again, and the key typed is not kept.
  await addKey(first, goodKey);
  await expect(main.getByRole('link', { name: AI_SETTINGS.reauthLink }).first()).toBeVisible();
  await expect(page.getByLabel(AI_SETTINGS.key, { exact: true })).toHaveValue('');
  await main.getByRole('link', { name: AI_SETTINGS.reauthLink }).first().click();
  await page.getByLabel(FORMS.reauth.password).fill(secrets().seedPassword);
  await page.getByRole('button', { name: FORMS.reauth.submit }).click();
  await page.waitForURL((url) => url.pathname === PAGE);

  await addKey(first, goodKey);
  await expect(card(first)).toContainText(`••••${goodKey.slice(-4)}`);
  await noKeyInPage();

  // «اختبار الاتصال»: the result and the models the key opens.
  await act(page, card(first), AI_SETTINGS.test);
  await expect(card(first).getByTestId('test-result')).toContainText(AI_SETTINGS.ok);
  await expect(card(first).getByTestId('test-result')).toContainText(MODEL);
  await noKeyInPage();

  const assign = async (entries: readonly string[]) => {
    await page.getByLabel(AI_SETTINGS.function, { exact: true }).selectOption(code);
    const fields = [
      [AI_SETTINGS.firstKey, AI_SETTINGS.firstModel],
      [AI_SETTINGS.secondKey, AI_SETTINGS.secondModel],
    ] as const;
    for (const [i, label] of entries.entries()) {
      const [key, model] = fields[i] ?? fields[0];
      await page.getByLabel(key, { exact: true }).selectOption({ label: `${label} (${AI_SETTINGS.hosted})` });
      await page.getByLabel(model, { exact: true }).fill(MODEL);
    }
    await actAndReload(page, main, AI_SETTINGS.assign);
  };
  const row = page.getByTestId(`ai-function-${code}`);
  const result = row.getByTestId('trial-result');

  await assign([first]);
  await expect(row).toContainText(MODEL);
  await act(page, row, AI_SETTINGS.trial);
  await expect(result).toContainText(AI_SETTINGS.output);
  await expect(result).toContainText('486.000 درهم');
  await noKeyInPage();

  // A second key, wrong, first in the chain: the request passes to the good one.
  await addKey(second, wrongKey);
  await expect(card(second)).toContainText(`••••${wrongKey.slice(-4)}`);
  await assign([second, first]);
  const before = generations.length;
  await act(page, row, AI_SETTINGS.trial);
  await expect(result).toContainText(AI_SETTINGS.output);
  expect(generations.slice(before)).toEqual([false, true]);
  await expectAccessible(page, '«إعدادات الذكاء الاصطناعي»');
  await noKeyInPage();

  // The good key disabled: nothing answers.
  await card(first).getByText(AI_SETTINGS.manage).click();
  await card(first).getByLabel(AI_SETTINGS.disable).check();
  await actAndReload(page, card(first), AI_SETTINGS.saveKey);
  await expect(card(first).getByText(AI_SETTINGS.disabled, { exact: true })).toBeVisible();
  await act(page, row, AI_SETTINGS.trial);
  await expect(result).toContainText(AI_SETTINGS.keyDisabled);

  for (const label of [second, first]) {
    await card(label).getByText(AI_SETTINGS.manage).click();
    await actAndReload(page, card(label), AI_SETTINGS.delete);
    await expect(card(label)).toHaveCount(0);
  }
  await expect(row).toContainText(AI_SETTINGS.unassigned);
  await noKeyInPage();
  expect(await mon.violations(page), 'CSP violations').toEqual([]);
  // The browser reports by itself the refusal asked for on purpose, before the password was given again.
  expect(mon.errors.filter((e) => !e.includes('status of 403'))).toEqual([]);
});
