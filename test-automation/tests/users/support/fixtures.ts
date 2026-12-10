import type { Browser, Page } from '@playwright/test';
import { test as base, expect, newCleanPage, observe } from '../../login/support/fixtures';
import { saveTestCaseScreenshot } from '../../login/support/screenshot';
import type { Credentials } from '../../login/support/test-data';
import { signIn, type SignedIn, type TestUser } from '../../dashboard/support/admin-api';
import { seedSession } from '../../dashboard/support/admin-dashboard.page';
import { createUser, deleteUserByEmail, testEmail, type NewUser } from './users-api';
import { categoryOf, resultsFor, USERS_IDS, USERS_PATHS, USERS_TIMEOUTS } from './users-config';
import { UsersPage } from './users.page';

/**
 * Throwaway users for one test. Everything created or tracked here is deleted after the
 * test, pass or fail, so no test ever changes the seed users.
 */
export class TempUsers {
  private readonly emails = new Set<string>();

  /** Creates a user through the API and tracks it for cleanup. */
  async create(options: NewUser): Promise<TestUser> {
    const email = options.email ?? testEmail(options.tag);
    this.track(email);
    return createUser({ ...options, email });
  }

  /** A fresh throwaway email (tracked: a user created with it in the UI is cleaned up too). */
  email(tag: string): string {
    return this.track(testEmail(tag));
  }

  track(email: string): string {
    this.emails.add(email.trim().toLowerCase());
    return email;
  }

  async cleanup(): Promise<void> {
    for (const email of this.emails) await deleteUserByEmail(email);
    this.emails.clear();
  }
}

/**
 * Fixtures for all Users tests (on top of the login fixtures: loginPage, dashboard).
 * Every test also saves a full-page screenshot of its result as
 *   test-results/users/<category>/screenshots/<browser>/test-case-users-<category>-<TC number>.png
 * where <category> is the spec's folder (access-navigation, user-list, search, ...).
 */
export const test = base.extend<{ usersPage: UsersPage; temp: TempUsers; resultScreenshot: void }>({
  usersPage: async ({ page }, use) => {
    await use(new UsersPage(page));
  },
  temp: async ({}, use) => {
    const temp = new TempUsers();
    await use(temp);
    await temp.cleanup();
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

/**
 * Opens the app in a NEW browser context, signed in as `creds` through the API (no login
 * form), on the chat workspace (normal user) or the admin console (admin).
 * Close it with page.context().close().
 */
export async function openAppAs(
  browser: Browser,
  creds: Credentials,
  path = USERS_PATHS.chat,
): Promise<{ page: Page; session: SignedIn }> {
  const page = await newCleanPage(browser);
  const session = await signIn(creds);
  await seedSession(page, session);
  await page.goto(path);
  await expect(
    page.getByTestId(USERS_IDS.composer).or(page.getByTestId(USERS_IDS.layout)).first(),
    `${creds.email} is signed in`,
  ).toBeVisible({ timeout: USERS_TIMEOUTS.ready });
  return { page, session };
}

/** A second Users page for the admin in its own browser context (another "tab"/browser). */
export async function openSecondAdminTab(browser: Browser): Promise<UsersPage> {
  const users = new UsersPage(await newCleanPage(browser));
  await users.openAsAdmin();
  return users;
}
