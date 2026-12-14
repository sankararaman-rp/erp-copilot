import { test, expect, observe } from '../support/fixtures';
import { adminSession, apiLogout, rawRequest } from '../../dashboard/support/admin-api';
import { auditMark, waitForAudit } from '../support/panels-api';
import { PANEL_IDS, PANEL_PATHS, PANEL_TEXT, PANEL_TIMEOUTS, PANELS, STORAGE } from '../support/panels-config';

/**
 * Common > Session (TC-COM-007..008). Logging out ends ALL of the admin's sessions; later tests sign in
 * again through adminSession(), which notices the old token no longer works.
 */
test.describe('Common - Session', () => {
  test('TC-COM-007 - Log out, then press browser Back', async ({ erpData, page }) => {
    await erpData.open();
    await erpData.openCollection('Companies');
    const token = erpData.session!.token;
    const mark = await auditMark();

    // 1. Log out
    await erpData.logout();
    // 2. Browser Back
    await page.goBack();
    await expect(erpData.loginEmail, 'login page after Back').toBeVisible({ timeout: PANEL_TIMEOUTS.ui });
    await expect(erpData.rows, 'no ERP records from cache').toHaveCount(0);
    await expect(erpData.cards, 'no ERP cards from cache').toHaveCount(0);
    // 3. Paste the Audit log URL
    await page.goto(PANEL_PATHS.audit);
    await expect(erpData.loginEmail, 'login page for #admin-audit').toBeVisible({ timeout: PANEL_TIMEOUTS.ready });
    await expect(page.getByTestId(PANEL_IDS.auditRow), 'no audit events').toHaveCount(0);

    for (const path of ['/api/data/snapshot', '/api/admin/audit', '/api/users']) {
      expect((await rawRequest('GET', path, token)).status(), `${path} with the old token: 401`).toBe(401);
    }
    const entry = await waitForAudit(mark, (a) => a.action === 'logout', "'logout' event");
    expect(entry.actor.toLowerCase(), 'logout by the admin').toBe(erpData.adminEmail.toLowerCase());
  });

  test('TC-COM-008 - Session token removed / expired while on a panel', async ({ adminConsole, page, pageErrors }) => {
    // a) Token expired on the server while on a panel, then a sidebar click.
    const session = await adminConsole.openAsAdmin(PANEL_PATHS.erpData);
    await adminConsole.expectPanel(PANELS[0]);
    expect((await apiLogout(session.token)).status(), 'session ended on the server').toBeLessThan(300);
    // js/app.js skips the admin data refresh for 5 s after sign-in ("Sign-in has just loaded everything"),
    // so a click inside that window never reaches the server. A real expiry happens long after sign-in.
    // The app may also notice the ended session by itself in that time (its own session checks) and go
    // to the login page with no click: both count. Toasts fade, so watch for the message all along.
    const expiredToast = adminConsole.toast(PANEL_TEXT.sessionExpired);
    let sawExpiredToast = false;
    const waitUntil = Date.now() + 6_000;
    while (Date.now() < waitUntil && !(await adminConsole.loginEmail.isVisible())) {
      sawExpiredToast ||= await expiredToast.isVisible();
      await page.waitForTimeout(250);
    }
    if (await adminConsole.loginEmail.isVisible()) observe('The app went to the login page by itself once the session ended (no click needed).');
    else await adminConsole.navItem(PANELS[1]).click();
    await expect(adminConsole.loginEmail, 'redirected to login').toBeVisible({ timeout: PANEL_TIMEOUTS.ui });
    await expect
      .poll(async () => (sawExpiredToast ||= await expiredToast.isVisible()), { message: 'session-expired message', timeout: PANEL_TIMEOUTS.ui })
      .toBe(true);
    await expect(page.getByTestId(PANEL_IDS.auditRow), 'no data loads').toHaveCount(0);
    await expect(adminConsole.loadingDatabase, 'no endless spinner').toHaveCount(0);

    // b) Auth token deleted from storage (DevTools > Application), then an action.
    await adminConsole.signInAgain(await adminSession(), PANEL_PATHS.settings);
    await adminConsole.expectPanel(PANELS[2]);
    await page.evaluate((key) => localStorage.removeItem(key), STORAGE.session);
    await adminConsole.navItem(PANELS[0]).click();
    await adminConsole.page.reload();
    await expect(adminConsole.loginEmail, 'token removed: login page').toBeVisible({ timeout: PANEL_TIMEOUTS.ready });
    await expect(page.getByTestId(PANEL_IDS.collectionCard), 'no data').toHaveCount(0);
    observe('With the token removed from storage, the page still holds it in memory until the next page load; the login page shows after reload.');

    expect(pageErrors, 'no JS errors').toEqual([]);
  });
});
