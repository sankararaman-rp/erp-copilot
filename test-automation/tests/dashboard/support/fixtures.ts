import { test as base, expect, newCleanPage, observe } from '../../login/support/fixtures';
import { saveTestCaseScreenshot } from '../../login/support/screenshot';
import { AdminDashboardPage } from './admin-dashboard.page';
import { AdminPages } from './admin-pages';
import { ChatPage } from './chat.page';
import { categoryOf, resultsFor } from './dashboard-config';

/**
 * Fixtures for all dashboard tests (on top of the login fixtures: loginPage, dashboard).
 * Every test also saves a full-page screenshot of its result as
 *   test-results/dashboard/<category>/screenshots/<browser>/test-case-dashboard-<category>-<TC number>.png
 * where <category> is the spec's folder: admin-user, security or ui.
 */
export const test = base.extend<{
  adminDashboard: AdminDashboardPage;
  adminPages: AdminPages;
  chat: ChatPage;
  resultScreenshot: void;
}>({
  adminDashboard: async ({ page }, use) => {
    await use(new AdminDashboardPage(page));
  },
  adminPages: async ({ page }, use) => {
    await use(new AdminPages(page));
  },
  chat: async ({ page }, use) => {
    await use(new ChatPage(page));
  },
  resultScreenshot: [
    async ({ page }, use, testInfo) => {
      await use();
      const { folder, prefix } = resultsFor(categoryOf(testInfo.file));
      await saveTestCaseScreenshot(page, testInfo, { resultsFolder: folder, prefix }).catch(() => {
        // the page may already be closed; never fail a test because of its screenshot
      });
    },
    { auto: true },
  ],
});

export { expect, newCleanPage, observe };
