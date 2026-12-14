import { test, expect } from '../support/fixtures';
import { PANEL_PATHS, PANEL_TEXT, PANELS } from '../support/panels-config';
import { AdminConsole, clickPanel } from '../support/panels.page';
import { sawLogin, watchLoginFlash } from '../support-extra/common-helpers';

/** Common > Navigation between ERP Data, Audit log and Settings (TC-COM-001..004). */
const [erp, audit, settingsPanel] = PANELS;

test.describe('Common - Navigation', () => {
  test('TC-COM-001 - Move between ERP Data, Audit log and Settings from the sidebar', async ({ adminConsole }) => {
    await adminConsole.openAsAdmin(PANEL_PATHS.dashboard);
    for (const panel of PANELS) {
      await clickPanel(adminConsole, panel);
      await expect(adminConsole.crumb, `${panel.label}: header 'Admin console'`).toHaveText(PANEL_TEXT.crumb);
    }
  });

  test('TC-COM-002 - Open each panel by direct URL', async ({ adminConsole, page }) => {
    await adminConsole.openAsAdmin(PANEL_PATHS.dashboard);
    for (const panel of PANELS) {
      // 1. New tab, 2. paste the panel URL
      const tab = await page.context().newPage();
      try {
        const console = new AdminConsole(tab);
        await console.goto(panel.path);
        await console.expectPanel(panel);
        await expect(console.main, `${panel.label}: not blank`).not.toBeEmpty();
        expect(new URL(tab.url()).hash, `${panel.label}: no redirect to Dashboard`).not.toBe('#admin');
      } finally {
        await tab.close();
      }
    }
  });

  test('TC-COM-003 - Browser Back / Forward between panels', async ({ adminConsole, page }) => {
    await adminConsole.openAsAdmin(PANEL_PATHS.dashboard);
    await clickPanel(adminConsole, erp);
    await clickPanel(adminConsole, audit);
    await clickPanel(adminConsole, settingsPanel);

    await page.goBack();
    await adminConsole.expectPanel(audit);
    await page.goBack();
    await adminConsole.expectPanel(erp);
    await page.goForward();
    await adminConsole.expectPanel(audit);
  });

  test('TC-COM-004 - Refresh (F5) on each panel', async ({ adminConsole, page }) => {
    await adminConsole.openAsAdmin(PANEL_PATHS.dashboard);
    await watchLoginFlash(page);
    for (const panel of PANELS) {
      await adminConsole.goto(panel.path);
      await adminConsole.expectPanel(panel);
      await page.keyboard.press('F5');
      await page.waitForLoadState('load');
      await adminConsole.waitForApp();
      await adminConsole.expectPanel(panel);
      await expect(adminConsole.loginEmail, `${panel.label}: still logged in`).toHaveCount(0);
      expect(await sawLogin(page), `${panel.label}: no flash of the login page`).toBe(false);
    }
  });
});
