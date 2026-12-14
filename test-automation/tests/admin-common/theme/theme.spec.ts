import { test, expect, observe } from '../support/fixtures';
import { adminSession } from '../../dashboard/support/admin-api';
import { contrastRatio } from '../../agents/support/ui-checks';
import { PANEL_PATHS, PANELS, STORAGE } from '../support/panels-config';
import type { AdminConsole } from '../support/panels.page';

/** Common > Theme (TC-COM-005..006): light / dark switch on the three panels and whether it is kept. */

/** Elements whose readability the sheet names: count badges, action pills, toggles, red buttons, buttons. */
const READABLE = ['.erp-collection-card .badge', '.adm-body .pill', '.switch-row .sr-text span', '.adm-body .danger-text', '.adm-body .btn'];

async function checkReadable(console: AdminConsole, theme: string, label: string): Promise<void> {
  for (const selector of READABLE) {
    const el = console.page.locator(selector).filter({ visible: true }).first();
    if (!(await el.count())) continue;
    const ratio = await contrastRatio(el);
    expect.soft(ratio, `${label} ${theme}: ${selector} readable (contrast ${ratio.toFixed(2)}:1)`).toBeGreaterThanOrEqual(3);
  }
}

test.describe('Common - Theme', () => {
  test('TC-COM-005 - Switch light / dark theme with the sun icon on each panel', async ({ adminConsole }) => {
    await adminConsole.openAsAdmin(PANEL_PATHS.erpData);
    for (const panel of PANELS) {
      await adminConsole.goto(panel.path);
      await adminConsole.expectPanel(panel);
      const before = await adminConsole.theme();
      const iconBefore = await adminConsole.themeButton.innerHTML();
      await checkReadable(adminConsole, before, panel.label);

      await adminConsole.themeButton.click();
      await expect.poll(() => adminConsole.theme(), { message: `${panel.label}: theme switches at once`, timeout: 2_000 }).not.toBe(before);
      const after = await adminConsole.theme();
      expect(await adminConsole.themeButton.innerHTML(), `${panel.label}: icon reflects the mode`).not.toBe(iconBefore);
      await checkReadable(adminConsole, after, panel.label);

      // Back to the starting theme for the next panel.
      await adminConsole.themeButton.click();
      await expect.poll(() => adminConsole.theme()).toBe(before);
    }
  });

  test('TC-COM-006 - Theme choice persists', async ({ adminConsole, page }) => {
    await adminConsole.openAsAdmin(PANEL_PATHS.erpData);
    // Precondition: theme switched to light.
    if ((await adminConsole.theme()) !== 'light') {
      await adminConsole.themeButton.click();
      await expect.poll(() => adminConsole.theme()).toBe('light');
    }
    // 1. Refresh
    await adminConsole.reload();
    expect(await adminConsole.theme(), 'kept after refresh').toBe('light');
    // 2. Another panel
    await adminConsole.navItem(PANELS[1]).click();
    await adminConsole.expectPanel(PANELS[1]);
    expect(await adminConsole.theme(), 'kept after navigation').toBe('light');
    // 3. Log out and log back in
    await adminConsole.logout();
    await adminConsole.signInAgain(await adminSession(), PANEL_PATHS.settings);
    const afterLogin = await adminConsole.theme();
    const stored = await page.evaluate((key) => localStorage.getItem(key) ?? '', STORAGE.workspace);
    if (afterLogin !== 'light') observe(`Theme after re-login: ${afterLogin} (theme is stored per browser: ${/"theme"/.test(stored)}).`);
    expect(afterLogin, 'kept after re-login (stored in this browser)').toBe('light');
  });
});
