import type { Page } from '@playwright/test';
import { test, expect, observe } from './support/fixtures';
import { PATHS, TEXT } from './support/config';
import { LoginPage } from './support/login.page';
import { DashboardPage } from './support/dashboard.page';
import { trackServerErrors } from './support/network';
import { ADMIN, SESSION_TIMEOUT_MINUTES, USER, type Credentials } from './support/test-data';

/** Picks "Admin" or "User" in the login page's role selector (dropdown or radio buttons). */
async function chooseRole(loginPage: LoginPage, role: 'admin' | 'user'): Promise<void> {
  const pattern = role === 'admin' ? /admin/i : /^\s*(normal\s)?user\s*$/i;
  const selector = loginPage.roleSelector;
  const tag = await selector.evaluate((el) => el.tagName.toLowerCase());
  if (tag === 'select') {
    const options = await selector.locator('option').allInnerTexts();
    const label = options.find((text) => pattern.test(text));
    if (!label) throw new Error(`No "${role}" option in role selector: ${options.join(', ')}`);
    await selector.selectOption({ label });
  } else {
    await loginPage.page.getByRole('radio', { name: pattern }).or(loginPage.page.getByLabel(pattern)).first().check();
  }
}

test.describe('Role Switching', () => {
  test.beforeEach(async ({ loginPage }) => {
    await loginPage.goto();
  });

  test('TC_ROLE_01 - Admin logs out, then user logs in on same browser', async ({ loginPage, dashboard }) => {
    await loginPage.loginAs(ADMIN);
    await dashboard.expectAdminDashboard();
    await dashboard.logout();

    await loginPage.loginAs(USER);

    await dashboard.expectUserDashboard();
    await dashboard.expectNoAdminFeatures();
  });

  test('TC_ROLE_02 - User logs out, then admin logs in on same browser', async ({ loginPage, dashboard }) => {
    await loginPage.loginAs(USER);
    await dashboard.expectUserDashboard();
    await dashboard.logout();

    await loginPage.loginAs(ADMIN);

    await dashboard.expectAdminDashboard();
  });

  test('TC_ROLE_03 - Admin in one tab, user logs in on another tab', async ({ page, loginPage, dashboard }) => {
    await loginPage.loginAs(ADMIN);
    await dashboard.expectAdminDashboard();

    const tab2 = await page.context().newPage();
    const tab2Login = new LoginPage(tab2);
    const tab2Dashboard = new DashboardPage(tab2);
    await tab2.goto(PATHS.login);
    await tab2.waitForTimeout(3_000); // let the app decide: login page or redirect to the dashboard
    if (!(await tab2Login.email.isVisible())) {
      observe('Login page in Tab 2 redirected to the admin dashboard; logged out in Tab 2 before user login');
      await tab2Login.waitForDashboardReady();
      await tab2Dashboard.logout();
    }
    await tab2Login.loginAs(USER);
    await tab2Dashboard.expectUserDashboard();

    await page.bringToFront();
    await page.reload();
    await page.waitForTimeout(3_000);
    if (await loginPage.root.isVisible()) {
      observe('Tab 1 was sent to the login page after refresh instead of showing the user view');
    } else {
      await loginPage.waitForDashboardReady();
      await dashboard.expectUserDashboard();
    }
    await dashboard.expectNoAdminFeatures(); // roles never mix
  });

  test("TC_ROLE_04 - Role selector: user credentials with 'Admin' role chosen", async ({ loginPage, dashboard }) => {
    test.skip(!(await loginPage.roleSelector.isVisible()), 'No role selector on the login page');

    await chooseRole(loginPage, 'admin');
    const result = await loginPage.attemptLogin(USER.email, USER.password);

    if (result.outcome === 'dashboard') {
      await loginPage.waitForDashboardReady();
      await dashboard.expectUserDashboard(); // lands on User Dashboard only
    } else {
      await loginPage.expectOnLoginPage(); // login refused
    }
    await dashboard.expectNoAdminFeatures();
  });

  test("TC_ROLE_05 - Role selector: admin credentials with 'User' role chosen", async ({ page, loginPage }) => {
    test.skip(!(await loginPage.roleSelector.isVisible()), 'No role selector on the login page');
    const serverErrors = trackServerErrors(page);

    await chooseRole(loginPage, 'user');
    const result = await loginPage.attemptLogin(ADMIN.email, ADMIN.password);

    observe(`Admin credentials with 'User' role -> outcome "${result.outcome}" ${result.message}`);
    expect(['dashboard', 'error'], 'behaves as designed (error or user view)').toContain(result.outcome);
    expect(result.message).not.toMatch(TEXT.technicalError);
    expect(serverErrors, 'no crash / server error').toEqual([]);
  });

  for (const [role, user] of [
    ['admin', ADMIN],
    ['user', USER],
  ] as [string, Credentials][]) {
    test(`TC_ROLE_06 - Session timeout after idle time (${role})`, async ({ page, loginPage, dashboard }) => {
      test.skip(!SESSION_TIMEOUT_MINUTES, 'Set SESSION_TIMEOUT_MINUTES in .env to run the idle-timeout test');
      const idleMs = (SESSION_TIMEOUT_MINUTES! + 1) * 60_000;
      test.setTimeout(idleMs + 5 * 60_000);

      await loginPage.loginAs(user);
      await loginPage.waitForDashboardReady();

      await page.waitForTimeout(idleMs); // stay idle beyond the timeout
      await clickAnyMenu(page, dashboard);

      await loginPage.expectOnLoginPage();
      await expect(page.getByText(TEXT.sessionExpired).filter({ visible: true }).first()).toBeVisible();
    });
  }
});

async function clickAnyMenu(page: Page, dashboard: DashboardPage): Promise<void> {
  const item = dashboard.navigationItems.first();
  if (await item.isVisible().catch(() => false)) await item.click();
  else await page.reload();
}
