import { expect, type Locator, type Page } from '@playwright/test';
import { SELECTORS, TEST_IDS, TEXT, TIMEOUTS } from './config';
import { escapeRegExp, type Credentials } from './test-data';

/**
 * After login:
 *   admin -> Admin console (#admin): sidebar links Users / Agents / ERP Data / Audit log / Settings,
 *            "Log out" button in the sidebar.
 *   user  -> Chat workspace (#new): user menu button (bottom-left) holding "Log out".
 */
export class DashboardPage {
  /** Visible admin console links (only admins have them). */
  readonly adminOnlyFeatures: Locator;
  readonly adminLogout: Locator;
  readonly userMenu: Locator;
  readonly userMenuLogout: Locator;
  readonly navigation: Locator;
  readonly navigationItems: Locator;
  readonly accessDenied: Locator;

  constructor(readonly page: Page) {
    this.adminOnlyFeatures = page.locator(SELECTORS.adminOnlyLinks).filter({ visible: true });
    this.adminLogout = page.getByTestId(TEST_IDS.adminLogout);
    this.userMenu = page.getByTestId(TEST_IDS.userMenu);
    this.userMenuLogout = page.getByTestId(TEST_IDS.userMenuLogout);
    this.navigation = page.getByRole('navigation').first();
    this.navigationItems = page.getByRole('navigation').getByRole('link').filter({ visible: true });
    this.accessDenied = page.getByText(TEXT.accessDenied).filter({ visible: true });
  }

  async expectAdminDashboard(): Promise<void> {
    await expect(this.page).toHaveURL(/#admin/, { timeout: TIMEOUTS.loginOutcome });
    await expect(this.adminOnlyFeatures.first()).toBeVisible({ timeout: TIMEOUTS.loginOutcome });
    await expect(this.adminLogout).toBeVisible();
  }

  /** Signed in as a normal user: chat workspace, no admin console links. */
  async expectUserDashboard(): Promise<void> {
    await expect(this.userMenu).toBeVisible({ timeout: TIMEOUTS.loginOutcome });
    await expect(this.adminOnlyFeatures).toHaveCount(0);
    await expect(this.adminLogout).toHaveCount(0);
  }

  async expectNoAdminFeatures(): Promise<void> {
    await expect(this.adminOnlyFeatures).toHaveCount(0);
    await expect(this.adminLogout).toHaveCount(0);
  }

  /** Name / role shown: admin sidebar shows email + "Admin"; user menu shows "User". */
  async expectIdentityShown(user: Credentials, role: 'admin' | 'user'): Promise<void> {
    if (role === 'admin') {
      const sidebar = this.page.getByRole('complementary').first();
      await expect(sidebar).toContainText(new RegExp(escapeRegExp(user.email), 'i'));
      // The sidebar text runs together ("ERP Adminadmin@...AdminLog out"), so check the
      // role badge element itself instead of a word match on the whole text.
      await expect(sidebar.getByText(TEXT.adminRoleBadge, { exact: true }).first()).toBeVisible();
    } else {
      // Accessible name is spaced: "RP R P SANKARARAMAN · Demo Org User".
      await expect(this.userMenu).toHaveAccessibleName(/\bUser\s*$/);
    }
  }

  async logout(): Promise<void> {
    if (await this.adminLogout.isVisible()) {
      await this.adminLogout.click();
    } else {
      await this.userMenu.click();
      await this.userMenuLogout.click();
    }
    await expect(this.page.getByTestId(TEST_IDS.emailInput)).toBeVisible({ timeout: TIMEOUTS.loginOutcome });
  }
}
