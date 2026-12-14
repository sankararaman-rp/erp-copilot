import { test, expect, observe, openSecondAdmin } from '../../admin-common/support/fixtures';
import { rawRequest } from '../../dashboard/support/admin-api';
import { ChatPage } from '../../dashboard/support/chat.page';
import { USER } from '../../login/support/test-data';
import { sqlInsertCounts } from '../../admin-common/support/exports';
import {
  auditMark,
  expectRefused,
  recordsWithId,
  restoreSampleData,
  serverCounts,
  tokenOf,
  waitForAudit,
} from '../../admin-common/support/panels-api';
import { COLLECTIONS, PANEL_PATHS, PANEL_TEXT, PANEL_TIMEOUTS, SECOND_ADMIN, SKIP_ERP_RESTORE } from '../../admin-common/support/panels-config';
import { ErpDataPage } from '../../admin-common/support/panels.page';
import { BASELINE_COUNTS, countsVsBaseline, exportSql, nonErpState, restoreViaUi } from '../support/settings-helpers';

/**
 * Settings > Restore sample ERP data (TC-SET-053..067).
 * Restoring resets MongoDB for EVERY user of the environment; the tests that restore are skipped when
 * SKIP_ERP_RESTORE=1 is set in .env. "Workspace data > Reset demo data" is out of scope.
 */
const skipRestore = () => test.skip(SKIP_ERP_RESTORE, 'SKIP_ERP_RESTORE=1: Restore sample ERP data is not run');

test.describe('Settings - Restore sample ERP data', () => {
  test('TC-SET-053 - Confirmation before restore', async ({ settings }) => {
    await settings.open();
    await settings.restoreDb.click();
    await expect(settings.confirmModal, 'confirmation dialog').toBeVisible({ timeout: PANEL_TIMEOUTS.ui });
    await expect(settings.confirmTitle).toHaveText(/restore sample erp data/i);
    await expect(settings.confirmMessage, 'warns that current ERP data will be replaced').toContainText(PANEL_TEXT.restoreWarning);
    await expect(settings.confirmButton, 'Confirm').toBeVisible();
    await expect(settings.confirmCancel, 'Cancel').toBeVisible();
    await settings.confirmCancel.click();
    await expect(settings.confirmModal).toBeHidden();
  });

  test('TC-SET-054 - Cancel restore', async ({ settings, page, records }) => {
    const custom = await records.create('companies');
    const restoreCalls: string[] = [];
    page.on('request', (r) => {
      if (r.url().includes('/api/admin/restore-db')) restoreCalls.push(r.method());
    });
    await settings.open();
    await settings.restoreDb.click();
    await settings.confirmCancel.click();
    await expect(settings.confirmModal).toBeHidden();
    await page.waitForTimeout(1_000);
    expect(restoreCalls, 'no restore request').toEqual([]);
    expect(await recordsWithId('companies', String(custom.company_id)), 'custom record still present').toHaveLength(1);
  });

  test('TC-SET-055 - Restore brings back the sample data', async ({ settings, records }) => {
    skipRestore();
    const custom = await records.create('companies');
    await settings.open();
    await restoreViaUi(settings);
    expect(await countsVsBaseline(), 'counts back to baseline').toEqual([]);
    expect(await recordsWithId('companies', String(custom.company_id)), 'custom record gone').toHaveLength(0);
    observe('Sample records cannot be edited from the admin console (Add record / Delete only), so the "edited value reverted" part is covered by the counts and the custom record.');
  });

  test('TC-SET-056 - ERP Data page shows restored counts', async ({ settings, page, records }) => {
    skipRestore();
    await records.create('companies');
    await settings.open();
    await restoreViaUi(settings);
    const erp = new ErpDataPage(page);
    erp.session = settings.session;
    await erp.open();
    for (const c of COLLECTIONS) await expect.poll(() => erp.cardCount(c.label), { message: `${c.label}: baseline, no stale cache` }).toBe(c.baseline);
  });

  test('TC-SET-057 - Restore touches only ERP data', async ({ settings }) => {
    skipRestore();
    const before = await nonErpState();
    await settings.open();
    await restoreViaUi(settings);
    const after = await nonErpState();
    expect(after.users, 'users unchanged').toBe(before.users);
    expect(after.policy, 'permission toggles unchanged').toEqual(before.policy);
    const lost = before.auditIds.filter((id) => !after.auditIds.includes(id));
    expect(lost.length, 'no audit event removed (beyond the 500-event window)').toBeLessThanOrEqual(Math.max(0, before.auditIds.length + 2 - 500));
    observe('Agents, documents, chats and schedules live in each browser and are not touched by a MongoDB restore.');
  });

  test('TC-SET-058 - Restore twice', async ({ settings }) => {
    skipRestore();
    await settings.open();
    await restoreViaUi(settings);
    await restoreViaUi(settings);
    expect(await countsVsBaseline(), 'same baseline, no duplicates').toEqual([]);
  });

  test('TC-SET-059 - Double-click Confirm', async ({ settings, page }) => {
    skipRestore();
    const calls: string[] = [];
    page.on('request', (r) => {
      if (r.url().includes('/api/admin/restore-db')) calls.push(r.method());
    });
    await settings.open();
    // Toasts disappear after a few seconds, so count every success toast as it is added instead of
    // counting what is on screen at the end.
    await page.evaluate((pattern) => {
      const re = new RegExp(pattern, 'i');
      const w = window as unknown as { __pwRestoredToasts: number };
      w.__pwRestoredToasts = 0;
      new MutationObserver((changes) => {
        for (const c of changes)
          for (const n of Array.from(c.addedNodes))
            if (n instanceof HTMLElement && n.closest('[data-testid="toast-container"]') && n.parentElement?.closest('[data-testid="toast-container"]') && re.test(n.textContent ?? '') && !n.parentElement.closest('[data-pw-counted]')) {
              n.setAttribute('data-pw-counted', '1');
              w.__pwRestoredToasts++;
            }
      }).observe(document.body, { childList: true, subtree: true });
    }, PANEL_TEXT.restored.source);
    await settings.restoreDb.click();
    await expect(settings.confirmModal).toBeVisible();
    await settings.confirmButton.dblclick().catch(() => undefined);
    await expect(settings.toast(PANEL_TEXT.restored).first()).toBeVisible({ timeout: PANEL_TIMEOUTS.server });
    await page.waitForTimeout(5_000); // room for a second restore to finish, if one was sent
    expect(calls.length, 'one restore request').toBe(1);
    expect(await page.evaluate(() => (window as unknown as { __pwRestoredToasts: number }).__pwRestoredToasts), 'one success message').toBe(1);
    expect(await countsVsBaseline(), 'counts exactly baseline').toEqual([]);
  });

  test('TC-SET-060 - Chat after restore', async ({ settings, page, records }) => {
    skipRestore();
    const name = `PW QA Test Industries ${Date.now() % 100000}`;
    const custom = await records.create('companies', { name });
    await settings.open();
    await restoreViaUi(settings);
    await settings.goto(PANEL_PATHS.chat);
    const chat = new ChatPage(page);
    await expect(chat.composer).toBeVisible({ timeout: PANEL_TIMEOUTS.ready });
    await chat.composer.fill(`What is the currency of ${name}?`);
    await chat.sendAndWait(PANEL_TIMEOUTS.reply);
    const answer = await chat.replyText();
    expect(answer, 'custom company no longer found').not.toContain(String(custom.company_id));
  });

  test('TC-SET-061 - SQL export after restore', async ({ settings, page }) => {
    skipRestore();
    await settings.open();
    await restoreViaUi(settings);
    await settings.reload(); // fresh snapshot in the page
    await settings.waitReady();
    const counts = sqlInsertCounts((await exportSql(page, settings)).text);
    for (const c of COLLECTIONS) expect.soft(counts[c.table] ?? 0, `${c.table}`).toBe(BASELINE_COUNTS[c.table]);
  });

  test('TC-SET-062 - Restore fails midway', async ({ settings, page }) => {
    skipRestore();
    const before = await serverCounts();
    await settings.open();
    await page.route('**/api/admin/restore-db', (route) => route.abort('internetdisconnected'));
    await settings.restoreDb.click();
    await settings.confirmButton.click();
    await expect(settings.errorToasts, 'clear error').toBeVisible({ timeout: PANEL_TIMEOUTS.ui });
    const after = await serverCounts();
    const baseline = Object.fromEntries(COLLECTIONS.map((c) => [c.table, c.baseline]));
    const unchanged = JSON.stringify(after) === JSON.stringify(before);
    const restored = JSON.stringify(after) === JSON.stringify(baseline);
    expect(unchanged || restored, 'fully restored or unchanged (no half-empty collections)').toBe(true);

    // Retry works
    await page.unroute('**/api/admin/restore-db');
    await restoreViaUi(settings);
    expect(await countsVsBaseline(), 'retry restores').toEqual([]);
    observe('Connection cut simulated by aborting the restore request in the browser.');
  });

  test('TC-SET-063 - Another admin viewing ERP Data during restore', async ({ browser, temp, records }) => {
    skipRestore();
    await records.create('companies');
    const creds = SECOND_ADMIN ?? (await temp.create({ tag: 'set063', role: 'admin' }));
    const b = await openSecondAdmin(browser, creds, PANEL_PATHS.erpData);
    const errors: string[] = [];
    b.page.on('pageerror', (e) => errors.push(e.message));
    try {
      const erpB = new ErpDataPage(b.page);
      erpB.session = b.session;
      await erpB.waitForCards();
      // 1. Admin A restores
      await restoreSampleData();
      // 2. Admin B refreshes
      await erpB.reload();
      await erpB.waitForCards();
      for (const c of COLLECTIONS) expect.soft(await erpB.cardCount(c.label), `${c.label}`).toBe(c.baseline);
      expect(errors, 'no crash').toEqual([]);
    } finally {
      await b.page.context().close();
    }
  });

  test('TC-SET-064 - Progress feedback', async ({ settings, page }) => {
    skipRestore();
    await settings.open();
    await page.route('**/api/admin/restore-db', async (route) => {
      await new Promise((r) => setTimeout(r, 3_000));
      await route.continue();
    });
    await settings.restoreDb.click();
    await settings.confirmButton.click();
    await page.waitForTimeout(500);
    const busy = await settings.restoreDb.evaluate(
      (el) => (el as HTMLButtonElement).disabled || el.getAttribute('aria-busy') === 'true' || !!el.querySelector('.spin, .spinner, [class*="spin"]'),
    );
    expect(busy, 'button disabled with a spinner while restoring').toBe(true);
    await expect(settings.toast(PANEL_TEXT.restored)).toBeVisible({ timeout: PANEL_TIMEOUTS.server });
    await expect(settings.restoreDb, 'enabled again when done').toBeEnabled();
  });

  test('TC-SET-065 - User role cannot restore', async () => {
    const before = await serverCounts();
    const res = await rawRequest('POST', '/api/admin/restore-db', await tokenOf(USER));
    await expectRefused(res, [403], 'POST /api/admin/restore-db with a user token');
    expect(await serverCounts(), 'data unchanged').toEqual(before);
  });

  test('TC-SET-066 - No token on restore', async () => {
    const before = await serverCounts();
    await expectRefused(await rawRequest('POST', '/api/admin/restore-db'), [401], 'POST /api/admin/restore-db without a token');
    expect(await serverCounts(), 'data unchanged').toEqual(before);
  });

  test('TC-SET-067 - Restore is audited', async ({ settings }) => {
    skipRestore();
    const mark = await auditMark();
    await settings.open();
    await restoreViaUi(settings);
    const entry = await waitForAudit(mark, (a) => /restor/i.test(`${a.action} ${a.detail}`), 'restore');
    expect(entry.actor.toLowerCase(), 'actor').toBe(settings.adminEmail.toLowerCase());
    expect(Date.now() - entry.ts, 'time').toBeLessThan(5 * 60_000);
  });
});
