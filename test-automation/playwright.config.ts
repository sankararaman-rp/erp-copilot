import { defineConfig, devices } from '@playwright/test';

import dotenv from 'dotenv';
import fs from 'fs';
import path from 'path';

/**
 * Single dev environment: URL and the two users (admin, normal user) come from .env
 * (copy .env.example to .env and fill it in).
 */
const envFile = path.resolve(__dirname, '.env');

if (!fs.existsSync(envFile)) {
  throw new Error(`.env not found at ${envFile} - copy .env.example to .env and fill it in`);
}
dotenv.config({ path: envFile, quiet: true });

if (!process.env.BASE_URL) {
  throw new Error('BASE_URL is missing in .env');
}

/**
 * Where results go. When the command targets one of these test folders, that run's
 * results (screenshots, HTML report, Playwright artifacts) go to the mapped folder;
 * any other run keeps the defaults (test-results/ and playwright-report/).
 *   npx playwright test tests/login/admin-user  ->  test-results/login/admin/
 * Decided once in the main process and passed to the workers through RESULTS_DIR.
 */
const RESULT_FOLDERS: Record<string, string> = {
  'login/admin-user': 'test-results/login/admin',
  'login/normal-user': 'test-results/login/normal-user',
  'dashboard/admin-user': 'test-results/dashboard/admin-user',
  'dashboard/security': 'test-results/dashboard/security',
  'dashboard/ui': 'test-results/dashboard/ui',
  // Whole dashboard suite - keep after the sub-folders above (first match wins).
  'tests/dashboard': 'test-results/dashboard/all',
  // Users page (admin console > Users): one folder per category, then the whole suite.
  'users/access-navigation': 'test-results/users/access-navigation',
  'users/user-list': 'test-results/users/user-list',
  'users/search': 'test-results/users/search',
  'users/filters': 'test-results/users/filters',
  'users/add-user': 'test-results/users/add-user',
  'users/edit-user': 'test-results/users/edit-user',
  'users/suspend-activate': 'test-results/users/suspend-activate',
  'users/reset-password': 'test-results/users/reset-password',
  'users/delete-user': 'test-results/users/delete-user',
  'users/admin-safeguards': 'test-results/users/admin-safeguards',
  'users/audit-integration': 'test-results/users/audit-integration',
  'users/security-api': 'test-results/users/security-api',
  'users/ui-accessibility': 'test-results/users/ui-accessibility',
  'users/performance': 'test-results/users/performance',
  'tests/users': 'test-results/users/all',
  // Agents (admin console > Agents, agent detail, workspace Agents list): one folder per category, then the whole suite.
  'agents/admin-agents-panel': 'test-results/agents/admin-agents-panel',
  'agents/agent-header-tabs': 'test-results/agents/agent-header-tabs',
  'agents/agent-overview': 'test-results/agents/agent-overview',
  'agents/instructions-compliance': 'test-results/agents/instructions-compliance',
  'agents/agent-knowledge': 'test-results/agents/agent-knowledge',
  'agents/agent-configuration': 'test-results/agents/agent-configuration',
  'agents/agent-analytics': 'test-results/agents/agent-analytics',
  'agents/workspace-agents-list': 'test-results/agents/workspace-agents-list',
  'agents/security-access': 'test-results/agents/security-access',
  'agents/non-functional': 'test-results/agents/non-functional',
  'tests/agents': 'test-results/agents/all',
  // Admin console > ERP Data, Audit log, Settings and the checks common to them: one folder per category, then each suite.
  'admin-common/navigation': 'test-results/admin-common/navigation',
  'admin-common/theme': 'test-results/admin-common/theme',
  'admin-common/session': 'test-results/admin-common/session',
  'admin-common/access-control': 'test-results/admin-common/access-control',
  'admin-common/compatibility': 'test-results/admin-common/compatibility',
  'admin-common/performance-ui': 'test-results/admin-common/performance-ui',
  'tests/admin-common': 'test-results/admin-common/all',
  'erp-data/collections-page': 'test-results/erp-data/collections-page',
  'erp-data/records-view': 'test-results/erp-data/records-view',
  'erp-data/search': 'test-results/erp-data/search',
  'erp-data/pagination': 'test-results/erp-data/pagination',
  'erp-data/company-drill-down': 'test-results/erp-data/company-drill-down',
  'erp-data/add-record-companies': 'test-results/erp-data/add-record-companies',
  'erp-data/add-record-other': 'test-results/erp-data/add-record-other',
  'erp-data/data-integrity': 'test-results/erp-data/data-integrity',
  'erp-data/security': 'test-results/erp-data/security',
  'erp-data/performance-accessibility': 'test-results/erp-data/performance-accessibility',
  'tests/erp-data': 'test-results/erp-data/all',
  'audit-log/event-list': 'test-results/audit-log/event-list',
  'audit-log/event-logging': 'test-results/audit-log/event-logging',
  'audit-log/search': 'test-results/audit-log/search',
  'audit-log/action-filter': 'test-results/audit-log/action-filter',
  'audit-log/export-csv': 'test-results/audit-log/export-csv',
  'audit-log/security': 'test-results/audit-log/security',
  'audit-log/performance-ui': 'test-results/audit-log/performance-ui',
  'tests/audit-log': 'test-results/audit-log/all',
  'settings/page': 'test-results/settings/page',
  'settings/permission-toggles': 'test-results/settings/permission-toggles',
  'settings/allow-live-ai': 'test-results/settings/allow-live-ai',
  'settings/allow-uploads': 'test-results/settings/allow-uploads',
  'settings/allow-agent-creation': 'test-results/settings/allow-agent-creation',
  'settings/settings-security': 'test-results/settings/settings-security',
  'settings/export-sql': 'test-results/settings/export-sql',
  'settings/restore-data': 'test-results/settings/restore-data',
  'tests/settings': 'test-results/settings/all',
};
if (process.env.RESULTS_DIR === undefined) {
  const cliArgs = process.argv.slice(2).map((arg) => arg.replace(/\\/g, '/'));
  // ERP Data / Audit log / Settings / common checks run together -> one combined folder.
  const panelSuites = ['tests/admin-common', 'tests/erp-data', 'tests/audit-log', 'tests/settings'].filter((suite) =>
    cliArgs.some((arg) => arg.includes(suite)),
  );
  const target = Object.keys(RESULT_FOLDERS).find((folder) => cliArgs.some((arg) => arg.includes(folder)));
  process.env.RESULTS_DIR = panelSuites.length > 1 ? 'test-results/admin-panels/all' : target ? RESULT_FOLDERS[target] : '';
}
const resultsDir = process.env.RESULTS_DIR;

/**
 * See https://playwright.dev/docs/test-configuration.
 */
export default defineConfig({
  testDir: './tests',

  /* Playwright's own per-test files (traces, failure screenshots, ...). */
  outputDir: resultsDir ? `${resultsDir}/artifacts` : 'test-results',

  /* One test at a time, in file order. The site:
     - rate-limits sign-in requests ("Too many requests"),
     - locks sign-in for 30s after 3 wrong passwords,
     - ends ALL sessions of a user when that user logs out.
     Running tests one by one avoids all three. */
  fullyParallel: false,
  workers: 1,

  /* Fail the build on CI if you accidentally left test.only in the source code. */
  forbidOnly: !!process.env.CI,
  /* Retry on CI only */
  retries: process.env.CI ? 1 : 0,

  /* Per-test time limit: Render (free tier) may need to wake up, and the app shows
     "Loading the company database..." after every sign-in. */
  timeout: 120_000,

  /* Reporter to use. See https://playwright.dev/docs/test-reporters */
  /* HTML report to open; results.json is read by scripts/run-all.js for the combined summary. */
  reporter: [
    ['html', { outputFolder: resultsDir ? `${resultsDir}/report` : 'playwright-report', open: 'never' }],
    ['json', { outputFile: resultsDir ? `${resultsDir}/results.json` : 'test-results/results.json' }],
    ['list'],
  ],

  /* Shared settings for all the projects below. See https://playwright.dev/docs/api/class-testoptions. */
  use: {
    /* Base URL to use in actions like `await page.goto('/')`. */
    baseURL: process.env.BASE_URL,

    /* Collect trace when retrying the failed test. See https://playwright.dev/docs/trace-viewer */
    trace: 'on-first-retry',

    /* Full-page screenshot at the end of every test (pass or fail), shown in the HTML report. */
    screenshot: { mode: 'on', fullPage: true },
  },

  /* Browsers. Pick one with --project=<name>; without --project every browser runs.
     chrome / edge use the Google Chrome / Microsoft Edge installed on this machine. */
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'chrome',
      use: { ...devices['Desktop Chrome'], channel: 'chrome' },
    },
    {
      name: 'edge',
      use: { ...devices['Desktop Edge'], channel: 'msedge' },
    },
    {
      name: 'firefox',
      use: { ...devices['Desktop Firefox'] },
    },
    {
      name: 'safari',
      use: { ...devices['Desktop Safari'] },
    },
  ],
});
