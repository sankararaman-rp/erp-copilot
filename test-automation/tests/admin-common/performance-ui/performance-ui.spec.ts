import { test, expect, observe } from '../support/fixtures';
import { adminSession } from '../../dashboard/support/admin-api';
import { seedSession } from '../../dashboard/support/admin-dashboard.page';
import { exportFrom } from '../support/exports';
import { PANEL_PATHS, PANEL_TEXT, PANEL_TIMEOUTS } from '../support/panels-config';
import { AuditLogPage, SettingsPage } from '../support/panels.page';

/** Common > Performance and UI (TC-COM-014..015). */
test.describe('Common - Performance & UI', () => {
  test('TC-COM-014 - First load after the app has been idle (Render cold start)', async ({ erpData, page }) => {
    // A cold start cannot be forced from a test: the ERP data answer is held back 5 s instead.
    await page.route('**/api/data/snapshot', async (route) => {
      await new Promise((r) => setTimeout(r, 5_000));
      await route.continue();
    });
    erpData.session = await adminSession();
    await seedSession(page, erpData.session);
    const reloads: string[] = [];
    page.on('framenavigated', (f) => {
      if (f === page.mainFrame()) reloads.push(f.url());
    });
    await page.goto(PANEL_PATHS.erpData);
    // A loader is shown while the data loads.
    await expect(
      page.getByText(PANEL_TEXT.loadingDatabase).or(page.locator('.spinner, .spin, [aria-busy="true"], .skeleton')).first(),
      'loader shown while waiting',
    ).toBeVisible({ timeout: PANEL_TIMEOUTS.ui });
    // Data loads without a manual refresh and without an error toast.
    await erpData.waitForCards();
    expect(await erpData.cardCount('Companies'), 'counts appear').toBeGreaterThan(0);
    await expect(erpData.errorToasts, 'no error toast').toHaveCount(0);
    expect(reloads.length, 'no manual refresh needed').toBe(1);
    observe('Render cold start simulated by delaying GET /api/data/snapshot by 5 s.');
  });

  test('TC-COM-015 - No console errors or failed requests in normal use', async ({ erpData, page, pageErrors, consoleErrors, failedRequests, policy }) => {
    await policy.remember();
    // ERP Data
    await erpData.open();
    await erpData.openCollection('Companies');
    await erpData.searchFor('acme');
    await erpData.searchFor('');
    await erpData.next.click();
    await erpData.prev.click();
    await erpData.goBack();
    await erpData.waitForCards();
    await erpData.openCollection('Invoices & Bills');
    await erpData.goBack();
    // Audit log
    const audit = new AuditLogPage(page);
    audit.session = erpData.session;
    await audit.open();
    await audit.searchFor('admin');
    await audit.filterAction('login');
    await audit.searchFor('');
    await exportFrom(page, () => audit.exportButton.click());
    // Settings
    const settings = new SettingsPage(page);
    settings.session = erpData.session;
    await settings.open();
    const was = await settings.isOn('allowLive');
    await settings.setTo('allowLive', !was);
    await settings.setTo('allowLive', was);
    await exportFrom(page, () => settings.exportSql.click());

    expect(pageErrors, 'no uncaught JS errors').toEqual([]);
    expect(failedRequests, 'no unexpected 4xx/5xx or failed requests').toEqual([]);
    expect.soft(consoleErrors, 'no console errors').toEqual([]);
  });
});
