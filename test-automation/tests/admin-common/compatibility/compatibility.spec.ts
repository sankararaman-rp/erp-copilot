import { test, expect, observe } from '../support/fixtures';
import { pageOverflowX } from '../../agents/support/ui-checks';
import { exportFrom } from '../support/exports';
import { PANEL_PATHS, PANEL_TIMEOUTS, PANELS, VIEWPORT_WIDTHS } from '../support/panels-config';
import { AuditLogPage, SettingsPage } from '../support/panels.page';
import { cardsPerRow, overflowingRight, overlappingChildren } from '../support-extra/common-helpers';

/**
 * Common > Compatibility and responsive layout (TC-COM-012..013).
 * TC-COM-012 runs in every browser project (chromium, chrome, edge, firefox, safari): run the suite
 * without --project to cover all of them; each run records its browser in the report.
 */
test.describe('Common - Compatibility', () => {
  test('TC-COM-012 - Panels on Chrome, Edge, Firefox, Safari', async ({ erpData, page }, testInfo) => {
    testInfo.annotations.push({ type: 'browser', description: testInfo.project.name });
    // ERP Data: open, search, paginate
    await erpData.open();
    await erpData.openCollection('Companies');
    await erpData.searchFor('Austin');
    await expect(erpData.rows.first()).toContainText('Austin');
    await erpData.searchFor('');
    await erpData.next.click();
    await expect(erpData.pageLabel).toContainText('Page 2 of');

    // Audit log: search, filter, export CSV
    const audit = new AuditLogPage(page);
    audit.session = erpData.session;
    await audit.open();
    await audit.filterAction('login');
    for (const row of await audit.readRows()) expect.soft(row.action).toBe('login');
    const csv = await exportFrom(page, () => audit.exportButton.click());
    expect(csv.text, 'CSV works').toMatch(/^Time,Actor,Role,Action,Detail/);

    // Settings: export SQL
    const settings = new SettingsPage(page);
    settings.session = erpData.session;
    await settings.open();
    const sql = await exportFrom(page, () => settings.exportSql.click());
    expect(sql.text, 'SQL export works').toContain('INSERT INTO');
    if (csv.via === 'clipboard') observe(`${testInfo.project.name}: exports arrive through the clipboard (no download capability outside claude.ai).`);
  });

  test('TC-COM-013 - Panels at laptop, tablet and mobile widths', async ({ erpData, page }) => {
    await erpData.open();
    for (const width of VIEWPORT_WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      // ERP Data cards reflow
      await erpData.goto(PANEL_PATHS.erpData);
      await erpData.waitForCards();
      const perRow = await cardsPerRow(erpData.cards);
      test.info().annotations.push({ type: 'layout', description: `${width}px: ${perRow} cards per row` });
      if (width <= 400) expect.soft(perRow, `${width}px: 1 card per row`).toBe(1);
      if (width >= 1366) expect.soft(perRow, `${width}px: several cards per row`).toBeGreaterThan(1);

      // Records table scrolls inside its container
      await erpData.openCollection('Companies');
      expect.soft(await pageOverflowX(page), `${width}px ERP Data: page itself does not scroll sideways`).toBeLessThanOrEqual(1);
      expect.soft(await overlappingChildren(page.locator('.erp-records-card .toolbar')), `${width}px: search / paging do not overlap`).toEqual([]);
      expect.soft(await overflowingRight(page, '.erp-detail-toolbar > *, .erp-records-card .toolbar > *'), `${width}px: buttons do not overflow`).toEqual([]);

      for (const panel of PANELS.slice(1)) {
        await erpData.goto(panel.path);
        await expect(erpData.pageTitle).toHaveText(panel.title, { timeout: PANEL_TIMEOUTS.ready });
        expect.soft(await pageOverflowX(page), `${width}px ${panel.label}: no sideways page scroll`).toBeLessThanOrEqual(1);
        expect.soft(await overflowingRight(page, '.adm-body .toolbar > *, .adm-body .btn'), `${width}px ${panel.label}: controls inside the window`).toEqual([]);
        const toolbar = page.locator('.adm-body .toolbar').first();
        if (await toolbar.count()) expect.soft(await overlappingChildren(toolbar), `${width}px ${panel.label}: toolbar items do not overlap`).toEqual([]);
      }
    }
  });
});

