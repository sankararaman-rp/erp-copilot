import { test, expect, observe } from '../../admin-common/support/fixtures';
import { PANEL_PATHS, PANEL_TIMEOUTS } from '../../admin-common/support/panels-config';
import { contrastRatio, overlaps, pageOverflowX } from '../../agents/support/ui-checks';

/**
 * Audit log > Performance & UI (TC-AUD-073 - 075). Budgets come from panels-config
 * (AUDIT_LOAD_BUDGET_MS, AUDIT_FILTER_BUDGET_MS in .env) and assume a warm server.
 */

test.describe('Audit log - Performance & UI', () => {
  test('TC-AUD-073 - Load and filter speed', async ({ page, auditLog }) => {
    // Warm up the server and sign in first, so only the Audit log load is timed.
    await auditLog.openAsAdmin(PANEL_PATHS.dashboard);

    const started = Date.now();
    await page.goto(PANEL_PATHS.audit);
    await expect(auditLog.rows.first(), 'events shown').toBeVisible({ timeout: PANEL_TIMEOUTS.ready });
    const loadMs = Date.now() - started;
    const total = await auditLog.countShown();

    const timeChange = async (action: () => Promise<void>) => {
      const before = await auditLog.count.innerText();
      const t = Date.now();
      await action();
      await expect(auditLog.count).not.toHaveText(before, { timeout: PANEL_TIMEOUTS.ui });
      return Date.now() - t;
    };
    const searchMs = await timeChange(() => auditLog.searchFor('admin'));
    const filterMs = await timeChange(() => auditLog.filterAction('logout'));
    test.info().annotations.push({ type: 'timing', description: `${total} events loaded in ${loadMs} ms; search ${searchMs} ms; filter ${filterMs} ms` });

    expect(loadMs, `events load within ${PANEL_TIMEOUTS.auditLoadBudget} ms`).toBeLessThanOrEqual(PANEL_TIMEOUTS.auditLoadBudget);
    expect.soft(searchMs, `search responds within ${PANEL_TIMEOUTS.auditFilterBudget} ms`).toBeLessThanOrEqual(PANEL_TIMEOUTS.auditFilterBudget);
    expect.soft(filterMs, `filter responds within ${PANEL_TIMEOUTS.auditFilterBudget} ms`).toBeLessThanOrEqual(PANEL_TIMEOUTS.auditFilterBudget);
  });

  test('TC-AUD-074 - Narrow screens', async ({ page, auditLog }) => {
    await auditLog.open();
    for (const width of [768, 375]) {
      await page.setViewportSize({ width, height: 900 });
      await auditLog.waitReady();
      expect(await pageOverflowX(page), `${width}px: page does not scroll sideways (table scrolls in its container)`).toBeLessThanOrEqual(1);
      const wrap = auditLog.table.locator('xpath=ancestor::div[contains(@class,"table-wrap")][1]');
      const scrolls = await wrap.evaluate((w) => getComputedStyle(w).overflowX);
      expect(['auto', 'scroll'], `${width}px: table container scrolls horizontally`).toContain(scrolls);

      const controls = [auditLog.search, auditLog.actionFilter, auditLog.exportButton];
      const boxes = [];
      for (const c of controls) {
        await expect(c, `${width}px: control visible`).toBeVisible();
        await expect(c, `${width}px: control inside the screen`).toBeInViewport();
        boxes.push((await c.boundingBox())!);
      }
      for (let i = 0; i < boxes.length; i++)
        for (let j = i + 1; j < boxes.length; j++) expect(overlaps(boxes[i], boxes[j]), `${width}px: controls ${i} and ${j} do not overlap`).toBe(false);
      await auditLog.searchFor('admin');
      await auditLog.filterAction('login');
      await expect(auditLog.count, `${width}px: still usable`).toHaveText(/events?$/);
      await auditLog.searchFor('');
      await auditLog.filterAction('All actions');
    }
  });

  test('TC-AUD-075 - Labels and contrast', async ({ auditLog }) => {
    await auditLog.open();
    await expect(auditLog.search, 'search box labelled').toHaveAccessibleName(/.+/);
    await expect(auditLog.actionFilter, 'dropdown labelled').toHaveAccessibleName(/.+/);
    await expect(auditLog.exportButton, 'export button labelled').toHaveAccessibleName(/Export CSV/);
    await expect(auditLog.table.getByRole('columnheader'), 'table headers announced').toHaveCount(4);

    const pills = auditLog.rows.locator('.pill');
    const n = Math.min(await pills.count(), 15);
    for (let i = 0; i < n; i++) {
      const ratio = await contrastRatio(pills.nth(i));
      expect.soft(ratio, `pill ${i} contrast ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(4.5);
    }
    for (const el of [auditLog.count, auditLog.table.locator('tbody td').first()]) {
      const ratio = await contrastRatio(el);
      expect.soft(ratio, `text contrast ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(4.5);
    }
    observe('Screen-reader output (NVDA / VoiceOver) is not automated; accessible names and roles are checked instead.');
  });
});
