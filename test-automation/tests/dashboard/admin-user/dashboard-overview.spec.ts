import { test, expect } from '../support/fixtures';
import { ADMIN } from '../../login/support/test-data';
import { ADMIN_DISPLAY_NAME, TILE_NAMES } from '../support/dashboard-config';

test.describe('Admin Dashboard - Overview', () => {
  test('TC-001 - Admin lands on Dashboard after a valid email sign-in', async ({ page, loginPage, adminDashboard }) => {
    await loginPage.goto();
    await loginPage.loginAs(ADMIN);

    await expect(page).toHaveURL(/#admin$/);
    await adminDashboard.waitReady();
    await expect(adminDashboard.layout).toContainText('Admin console');
    await expect(adminDashboard.pageTitle).toHaveText('Dashboard');
    await expect(adminDashboard.navDashboard, 'Dashboard is highlighted in the sidebar').toHaveAttribute('aria-current', 'page');
    for (const name of TILE_NAMES) await expect(adminDashboard.tile(name), `"${name}" tile`).toBeVisible();
    await expect(adminDashboard.stats.locator('b[data-testid^="adm-stat-"]'), '7 stat tiles').toHaveCount(7);
    await expect(adminDashboard.aiDashboard).toContainText('AI COMMAND CENTER');
    await expect(page.getByRole('heading', { name: 'Recent activity' })).toBeVisible();
    await expect(adminDashboard.recentActivity).toBeVisible();
    await expect(adminDashboard.adminName, 'footer shows the admin name').toHaveText(ADMIN_DISPLAY_NAME);
    await expect(adminDashboard.roleBadge, 'footer shows the Admin badge').toHaveText('Admin');
  });
});
