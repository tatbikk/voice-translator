// Phase 3, lot 7 acceptance, in the browser (desktop and phone): the litigant's space and the space of public-law persons.
//   - a litigant who has verified nothing verifies his e-mail and his phone with the codes of «صندوق الرسائل الصادرة», is
//     refused «قبول التبليغ الإلكتروني» until the declaration is ticked, re-authenticates, accepts, and reads the date and
//     hour of his acceptance; his file then appears in his list; he changes his phone with the code of the new value and
//     reads the receipt. Each project acts with its own litigant (an acceptance is written once; seed-data/institution.ts);
//   - the supervisor of the demo administration creates a sub-account, allocates a file to it (the staff member of the
//     legal service no longer sees it), allocates it back (he sees it in «القائمة الموحدة»), and records an electronic
//     address, which a code verifies; the staff member sees neither the sub-accounts nor the opening log.
// No page breaks the content security policy, and the pages pass the accessibility check.
import { expect, test, type Browser, type Page } from '@playwright/test';
import { DEMO_ACCOUNTS, DEMO_CASES, demoEmail } from '../../src/cli/seed-data/accounts';
import { expectAccessible, expectNoViolation, loginUi, monitor, newOutboxCode, outboxCodes, passGateUi, reauthUi, useOwnAddress, type Monitor } from '../helpers/e2e';
import { INSTITUTION, LITIGANT_SPACE } from '../helpers/labels';

const account = (key: string) => {
  const found = DEMO_ACCOUNTS.find((a) => a.email === demoEmail(key));
  if (!found) throw new Error(`no seeded account ${key}`);
  return found;
};

function numberOf(number: number): string {
  const demo = DEMO_CASES.find((c) => c.court === 'firstInstance' && c.number === number);
  if (!demo) throw new Error(`no seeded file ${String(number)}`);
  return `${String(demo.number)}/${String(demo.code)}/${String(demo.year)}`;
}

async function signedIn(browser: Browser, key: string): Promise<{ page: Page; mon: Monitor; close: () => Promise<void> }> {
  const context = await browser.newContext();
  await useOwnAddress(context);
  const page = await context.newPage();
  const mon = await monitor(context, page);
  await passGateUi(page, '/login');
  await loginUi(page, account(key));
  return { page, mon, close: () => context.close() };
}

/** The code the next message carries: «صندوق الرسائل الصادرة» is read before the act and after it. */
async function codeAfter(page: Page, act: () => Promise<void>): Promise<string> {
  const outbox = await page.context().newPage();
  try {
    const before = await outboxCodes(outbox);
    await act();
    return await newOutboxCode(outbox, before);
  } finally {
    await outbox.close();
  }
}

async function confirmDialog(page: Page, name: string): Promise<void> {
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name, exact: true }).click();
}

test.describe('the litigant’s space (Phase 3, lot 7)', () => {
  test('the litigant verifies his e-mail and phone, accepts electronic service and reads the date, then changes his phone', async ({ browser }, info) => {
    test.setTimeout(240_000);
    const desktop = info.project.name === 'desktop';
    const key = desktop ? 'litigant.verifying' : 'litigant.verifying.second';
    const file = numberOf(desktop ? 1188 : 1067);
    const litigant = await signedIn(browser, key);
    try {
      const { page, mon } = litigant;
      await page.goto('/account');
      await expect(page.getByRole('heading', { name: LITIGANT_SPACE.verify, level: 2 })).toBeVisible();
      await expectAccessible(page, '«الحساب الشخصي» of a litigant');

      // «التحقق من البريد الإلكتروني والهاتف»: the code of each channel, read in the outbox.
      for (const [channel, send, code, confirm] of [
        ['EMAIL', LITIGANT_SPACE.sendEmail, LITIGANT_SPACE.codeEmail, LITIGANT_SPACE.confirmEmail],
        ['PHONE', LITIGANT_SPACE.sendPhone, LITIGANT_SPACE.codePhone, LITIGANT_SPACE.confirmPhone],
      ] as const) {
        const section = page.locator(`section[data-channel="${channel}"]`);
        const digits = await codeAfter(page, async () => {
          await section.getByRole('button', { name: send, exact: true }).click();
          await expect(section.getByLabel(code)).toBeVisible();
        });
        await section.getByLabel(code).fill(digits);
        await section.getByRole('button', { name: confirm, exact: true }).click();
        await expect(section.getByRole('status').first()).toHaveText(LITIGANT_SPACE.verified);
      }

      // «قبول التبليغ الإلكتروني»: the box is not ticked beforehand, and the declaration is required.
      const declaration = page.getByRole('checkbox', { name: LITIGANT_SPACE.checkbox });
      await expect(declaration).not.toBeChecked();
      await reauthUi(page);
      await page.goto('/account');
      await page.getByRole('button', { name: LITIGANT_SPACE.accept, exact: true }).click();
      await confirmDialog(page, LITIGANT_SPACE.ok);
      await expect(page.getByRole('alert').filter({ hasText: LITIGANT_SPACE.declarationRequired })).toBeVisible();
      // The page was left to re-authenticate: the channels read as verified from the server.
      await expect(page.locator('section[data-channel="EMAIL"]').getByRole('status').first()).toContainText('تم التحقق يوم');
      await page.getByRole('checkbox', { name: LITIGANT_SPACE.checkbox }).check();
      await page.getByRole('button', { name: LITIGANT_SPACE.accept, exact: true }).click();
      await confirmDialog(page, LITIGANT_SPACE.ok);
      const accepted = page.getByTestId('e-service-accepted');
      await expect(accepted).toContainText(LITIGANT_SPACE.accepted, { timeout: 20_000 });
      const stated = await accepted.innerText();
      await page.reload();
      await expect(page.getByTestId('e-service-accepted')).toHaveText(stated);

      // His file is in his list from now on.
      await page.goto('/cases');
      await expect(page.locator('a', { hasText: file }).first()).toBeVisible();

      // «تغيير العنوان أو الهاتف»: the code of the new value, then the receipt.
      await page.goto('/account');
      await page.getByLabel(LITIGANT_SPACE.changeChannel).selectOption('PHONE');
      await page.getByLabel(LITIGANT_SPACE.newPhone).fill(desktop ? '+000 0000 0901' : '+000 0000 0902');
      const digits = await codeAfter(page, async () => {
        await page.getByRole('button', { name: LITIGANT_SPACE.sendChange, exact: true }).click();
        await expect(page.getByLabel(LITIGANT_SPACE.changeCode)).toBeVisible();
      });
      await page.getByLabel(LITIGANT_SPACE.changeCode).fill(digits);
      await page.getByRole('button', { name: LITIGANT_SPACE.confirmChange, exact: true }).click();
      await confirmDialog(page, LITIGANT_SPACE.ok);
      await expect(page.getByTestId('contact-change-receipt')).toContainText(LITIGANT_SPACE.receipt, { timeout: 20_000 });
      // The refusal of the unticked declaration is the one 422 the browser reports; nothing else, and no policy violation.
      expect(await mon.violations(page), 'CSP violations on «الحساب الشخصي» of a litigant').toEqual([]);
      expect(mon.errors.filter((e) => !/status of 422/.test(e)), 'console errors on «الحساب الشخصي» of a litigant').toEqual([]);
    } finally {
      await litigant.close();
    }
  });
});

test.describe('the space of public-law persons (Phase 3, lot 7)', () => {
  test('the supervisor creates a sub-account and allocates a file; the staff member sees it only where it is allocated to his unit', async ({ browser }, info) => {
    test.setTimeout(240_000);
    const file = numberOf(1103);
    const other = numberOf(1150);
    const unitName = `المصلحة التجريبية ${info.project.name === 'desktop' ? 'الأولى' : 'الثانية'}`;
    const supervisor = await signedIn(browser, 'administration.supervisor');
    const staff = await signedIn(browser, 'administration.litigation');
    const rows = (page: Page) => page.getByTestId('institution-file');
    try {
      const { page, mon } = supervisor;
      await page.goto('/institution');
      await expect(page.getByRole('heading', { name: INSTITUTION.list, level: 2 })).toBeVisible();
      await expect(page.getByRole('heading', { name: INSTITUTION.units, level: 2 })).toBeVisible();
      await expect(page.getByRole('heading', { name: INSTITUTION.log, level: 2 })).toBeVisible();
      await expect(rows(page).filter({ hasText: file })).toHaveCount(1);
      await expect(rows(page).filter({ hasText: other })).toHaveCount(1);
      await expectAccessible(page, '/institution of the supervisor');

      // The staff member of the legal service sees both files, and neither the sub-accounts nor the opening log.
      await staff.page.goto('/institution');
      await expect(rows(staff.page).filter({ hasText: file })).toHaveCount(1);
      await expect(rows(staff.page).filter({ hasText: other })).toHaveCount(1);
      await expect(staff.page.getByRole('heading', { name: INSTITUTION.units, level: 2 })).toHaveCount(0);
      await expect(staff.page.getByRole('heading', { name: INSTITUTION.log, level: 2 })).toHaveCount(0);
      await expect(staff.page.getByRole('button', { name: new RegExp(INSTITUTION.createUnit) })).toHaveCount(0);

      // «إنشاء حساب فرعي».
      await page.getByLabel(INSTITUTION.unitName).fill(unitName);
      await page.getByRole('button', { name: INSTITUTION.createUnit, exact: true }).click();
      await confirmDialog(page, INSTITUTION.ok);
      await expect(page.getByTestId('institution-units')).toContainText(unitName, { timeout: 20_000 });

      // «توزيع الملف على مصلحة»: to the new unit, which the staff member does not belong to.
      const allocate = async (unit: string) => {
        const row = rows(page).filter({ hasText: file });
        await row.getByLabel(`المصلحة المسند إليها الملف ${file}`).selectOption({ label: unit });
        await row.getByRole('button', { name: `توزيع الملف ${file}`, exact: true }).click();
        await confirmDialog(page, INSTITUTION.ok);
        await expect(rows(page).filter({ hasText: file }).getByRole('cell').nth(1)).toHaveText(unit, { timeout: 20_000 });
      };
      await allocate(unitName);
      await staff.page.reload();
      await expect(rows(staff.page).filter({ hasText: file })).toHaveCount(0);
      await expect(rows(staff.page).filter({ hasText: other })).toHaveCount(1);

      // Allocated back to the legal service: he sees it in «القائمة الموحدة» again.
      await allocate(INSTITUTION.legalService);
      await staff.page.reload();
      await expect(rows(staff.page).filter({ hasText: file })).toHaveCount(1);

      // «العناوين الإلكترونية وأرقام الهاتف»: an address, after the identity check, verified by its code.
      await reauthUi(page);
      await page.goto('/institution');
      const value = `e2e-${info.project.name}-${String(Date.now())}@demo.mahkama.example`;
      await page.getByLabel(INSTITUTION.contactValue).fill(value);
      const digits = await codeAfter(page, async () => {
        await page.getByRole('button', { name: INSTITUTION.addContact, exact: true }).click();
        await confirmDialog(page, INSTITUTION.ok);
        await expect(page.getByTestId('institution-contacts')).toContainText(INSTITUTION.pending, { timeout: 20_000 });
      });
      const entry = page.getByTestId('institution-contacts').getByRole('listitem').filter({ hasText: value });
      await entry.getByLabel(value, { exact: false }).fill(digits);
      await entry.getByRole('button', { name: INSTITUTION.confirmContact, exact: true }).click();
      await expect(page.getByTestId('institution-contacts').getByRole('listitem').filter({ hasText: value })).toContainText(INSTITUTION.verified, { timeout: 20_000 });
      await expectNoViolation(page, mon, '/institution of the supervisor');
      await expectNoViolation(staff.page, staff.mon, '/institution of the staff member');
    } finally {
      await supervisor.close();
      await staff.close();
    }
  });
});
