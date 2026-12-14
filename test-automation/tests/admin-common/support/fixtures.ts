import { expect as baseExpect, type Browser, type Page } from '@playwright/test';
import { test as base, expect, newCleanPage, observe } from '../../login/support/fixtures';
import { saveTestCaseScreenshot } from '../../login/support/screenshot';
import type { Credentials } from '../../login/support/test-data';
import { signIn, type SignedIn } from '../../dashboard/support/admin-api';
import { seedSession } from '../../dashboard/support/admin-dashboard.page';
import { ChatPage } from '../../dashboard/support/chat.page';
import { TempUsers } from '../../users/support/fixtures';
import { captureExports } from './exports';
import { PolicyGuard, TempRecords } from './panels-api';
import { PANEL_IDS, PANEL_PATHS, PANEL_TIMEOUTS, resultsFor } from './panels-config';
import { AdminConsole, AuditLogPage, ErpDataPage, SettingsPage, Workspace } from './panels.page';

/**
 * Fixtures for the Admin console > ERP Data, Audit log and Settings tests, and the checks common to
 * all three (tests/admin-common, tests/erp-data, tests/audit-log, tests/settings).
 * All page objects share the test's `page`. Every page records clipboard exports (exports.ts).
 * Every test also saves a full-page screenshot of its result as
 *   test-results/<area>/<category>/screenshots/<browser>/test-case-<area>-<category>-<TC number>.png
 */
export const test = base.extend<{
  adminConsole: AdminConsole;
  erpData: ErpDataPage;
  auditLog: AuditLogPage;
  settings: SettingsPage;
  workspace: Workspace;
  chat: ChatPage;
  /** Throwaway users (pw.auto.*), deleted after the test. */
  temp: TempUsers;
  /** ERP records created by the test, deleted after it. */
  records: TempRecords;
  /** Puts the permission settings back as they were before the test. */
  policy: PolicyGuard;
  /** Uncaught JavaScript errors on the page during the test. */
  pageErrors: string[];
  /** Console messages of type "error" during the test. */
  consoleErrors: string[];
  /** Browser dialogs (alert/confirm) opened during the test - an XSS payload would open one. */
  dialogs: string[];
  /** Requests that failed or got a 4xx/5xx answer during the test. */
  failedRequests: string[];
  resultScreenshot: void;
}>({
  page: async ({ page }, use) => {
    await captureExports(page);
    await use(page);
  },
  adminConsole: async ({ page }, use) => {
    await use(new AdminConsole(page));
  },
  erpData: async ({ page }, use) => {
    await use(new ErpDataPage(page));
  },
  auditLog: async ({ page }, use) => {
    await use(new AuditLogPage(page));
  },
  settings: async ({ page }, use) => {
    await use(new SettingsPage(page));
  },
  workspace: async ({ page }, use) => {
    await use(new Workspace(page));
  },
  chat: async ({ page }, use) => {
    await use(new ChatPage(page));
  },
  temp: async ({}, use) => {
    const temp = new TempUsers();
    await use(temp);
    await temp.cleanup();
  },
  records: async ({}, use) => {
    const records = new TempRecords();
    await use(records);
    await records.cleanup();
  },
  policy: async ({}, use) => {
    const guard = new PolicyGuard();
    await use(guard);
    await guard.restore();
  },
  pageErrors: async ({ page }, use) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await use(errors);
  },
  consoleErrors: async ({ page }, use) => {
    const errors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });
    await use(errors);
  },
  dialogs: async ({ page }, use) => {
    const opened: string[] = [];
    page.on('dialog', (dialog) => {
      opened.push(`${dialog.type()}: ${dialog.message()}`);
      dialog.dismiss().catch(() => {});
    });
    await use(opened);
  },
  failedRequests: async ({ page }, use) => {
    const failed: string[] = [];
    page.on('requestfailed', (r) => failed.push(`FAILED ${r.method()} ${r.url()} ${r.failure()?.errorText ?? ''}`));
    page.on('response', (r) => {
      if (r.status() >= 400) failed.push(`${r.status()} ${r.request().method()} ${r.url()}`);
    });
    await use(failed);
  },
  resultScreenshot: [
    async ({ page }, use, testInfo) => {
      await use();
      const { folder, prefix } = resultsFor(testInfo.file);
      await saveTestCaseScreenshot(page, testInfo, { resultsFolder: folder, prefix }).catch(() => {
        // the page may already be closed; never fail a test because of its screenshot
      });
    },
    { auto: true },
  ],
});

export { expect, newCleanPage, observe };

/**
 * Opens the app in a NEW browser context, signed in as `creds` through the API (no login form), on
 * `path`. Exports are captured there too. Close it with page.context().close().
 */
export async function openAppAs(browser: Browser, creds: Credentials, path: string = PANEL_PATHS.chat): Promise<{ page: Page; session: SignedIn }> {
  const page = await newCleanPage(browser);
  await captureExports(page);
  const session = await signIn(creds);
  await seedSession(page, session);
  await page.goto(path);
  // Signed in = the chat box, the admin console, the access-denied page, or the workspace sidebar
  // (pages such as #knowledge have no chat box).
  await baseExpect(
    page
      .getByTestId(PANEL_IDS.composer)
      .or(page.getByTestId(PANEL_IDS.layout))
      .or(page.getByTestId(PANEL_IDS.accessDenied))
      .or(page.getByRole('complementary', { name: 'Sidebar' }))
      .first(),
    `${creds.email} is signed in`,
  ).toBeVisible({ timeout: PANEL_TIMEOUTS.ready });
  await baseExpect(page.getByText(/loading the company database/i).filter({ visible: true })).toHaveCount(0, { timeout: PANEL_TIMEOUTS.ready });
  return { page, session };
}

/** A second admin console in its own browser context (another browser), signed in as `creds`. */
export async function openSecondAdmin(browser: Browser, creds: Credentials, path: string): Promise<AdminConsole> {
  const { page, session } = await openAppAs(browser, creds, path);
  const console = new AdminConsole(page);
  console.session = session;
  return console;
}

/** A second tab in the SAME browser context (same storage and session), opened on `path`. */
export async function openSecondTab(page: Page, path: string): Promise<Page> {
  const second = await page.context().newPage();
  await second.goto(path);
  await baseExpect(second.getByText(/loading the company database/i).filter({ visible: true })).toHaveCount(0, {
    timeout: PANEL_TIMEOUTS.ready,
  });
  return second;
}
