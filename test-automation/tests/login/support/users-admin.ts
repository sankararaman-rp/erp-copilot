import { expect, test, type Browser, type Locator, type Page, type Response } from '@playwright/test';
import { TIMEOUTS } from './config';
import { LoginPage } from './login.page';
import { ADMIN, type Credentials } from './test-data';

/** Every user created by the tests has an email starting with this, so leftovers are easy to find. */
export const TEST_USER_PREFIX = 'pw.auto.';

/** Meets the app's rule: at least 10 characters with a letter and a number. */
const TEST_USER_PASSWORD = 'AutoTest#2026x';

/** Saving a user is slow on the server (~4s, more when Render is busy), so allow plenty of time. */
const SERVER_TIMEOUT = TIMEOUTS.loginOutcome;
/** Time for the Users list / toast to update after the server answered. */
const UI_TIMEOUT = 30_000;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Drives the admin console's Users page (#admin-users) in its own browser context,
 * signed in as the admin from .env, to prepare accounts for the user life-cycle tests:
 * create, suspend, delete, reset password.
 *
 * Every change waits for the server's answer (POST/PATCH/DELETE /api/users...) instead of
 * a fixed time, and fails with the server's status code if the change was rejected.
 */
export class UsersAdmin {
  private constructor(private readonly page: Page) {}

  /** Opens a separate browser context, signs in as admin and opens the Users page. */
  static async open(browser: Browser): Promise<UsersAdmin> {
    const context = await browser.newContext({ baseURL: test.info().project.use.baseURL });
    const page = await context.newPage();
    const loginPage = new LoginPage(page);
    await loginPage.goto();
    await loginPage.loginAs(ADMIN);
    const admin = new UsersAdmin(page);
    await admin.openUsersPage();
    return admin;
  }

  async openUsersPage(): Promise<void> {
    await this.page.goto('/#admin-users');
    await expect(this.page.getByTestId('adm-btn-add-user')).toBeVisible({ timeout: SERVER_TIMEOUT });
  }

  private row(email: string): Locator {
    return this.page.getByRole('row').filter({ hasText: email });
  }

  private toast(text: RegExp): Locator {
    return this.page.getByTestId('toast-container').getByText(text).last();
  }

  /**
   * Runs a UI action that changes a user and waits for the server's answer.
   * "Too many requests" (429) is waited out and the action retried.
   */
  private async changeOnServer(what: string, action: () => Promise<void>): Promise<Response> {
    for (let attempt = 1; ; attempt++) {
      const answer = this.page.waitForResponse(
        (r) => r.url().includes('/api/users') && r.request().method() !== 'GET',
        { timeout: SERVER_TIMEOUT },
      );
      await action();
      const response = await answer;
      if (response.status() === 429 && attempt < 3) {
        const wait = TIMEOUTS.rateLimitWait * attempt;
        test.info().setTimeout(test.info().timeout + wait + SERVER_TIMEOUT);
        await sleep(wait);
        continue;
      }
      expect(response.status(), `${what}: server answered ${response.status()} ${response.statusText()}`).toBeLessThan(400);
      return response;
    }
  }

  /** Add user -> returns the new user's credentials. `tag` ends up in the email (e.g. "new"). */
  async createUser(tag: string): Promise<Credentials> {
    const email = `${TEST_USER_PREFIX}${tag}.${Date.now()}@example.com`;
    await this.page.getByTestId('adm-btn-add-user').click();
    await this.page.getByTestId('adm-input-user-name').fill(`PW Auto ${tag}`);
    await this.page.getByTestId('adm-input-user-email').fill(email);
    await this.page.getByTestId('adm-select-user-role').selectOption({ label: 'User' });
    await this.page.getByTestId('adm-input-user-password').fill(TEST_USER_PASSWORD);

    await this.changeOnServer(`Add user ${email}`, () => this.page.getByTestId('adm-btn-save-user').click());

    await expect(this.row(email), 'new user is listed').toBeVisible({ timeout: UI_TIMEOUT });
    return { email, password: TEST_USER_PASSWORD };
  }

  /** Suspend (deactivate) - takes effect at once, no confirmation. */
  async suspendUser(email: string): Promise<void> {
    await this.changeOnServer(`Suspend ${email}`, () =>
      this.row(email).getByTestId('adm-btn-toggle-status').click(),
    );
    await expect(this.toast(/suspended/i), 'user is suspended').toBeVisible({ timeout: UI_TIMEOUT });
  }

  /** Delete -> confirm "Delete user". */
  async deleteUser(email: string): Promise<void> {
    await this.changeOnServer(`Delete ${email}`, async () => {
      await this.row(email).getByTestId('adm-btn-delete-user').click();
      await this.page.getByTestId('btn-confirm').click();
    });
    await expect(this.row(email), 'user is removed from the list').toHaveCount(0, { timeout: UI_TIMEOUT });
  }

  /** Reset password -> returns the temporary password shown in the toast. */
  async resetPassword(email: string): Promise<string> {
    await this.changeOnServer(`Reset password ${email}`, async () => {
      await this.row(email).getByTestId('adm-btn-reset-password').click();
      await this.page.getByTestId('btn-confirm').click();
    });
    const toast = this.toast(/Temporary password for/i);
    await expect(toast, 'temporary password is shown').toBeVisible({ timeout: UI_TIMEOUT });
    const temporary = (await toast.innerText()).split(':').pop()!.replace('✕', '').trim();
    expect(temporary, 'temporary password is shown').not.toBe('');
    return temporary;
  }

  /** Deletes users created by earlier runs that did not clean up (e.g. a crashed run). */
  async deleteLeftoverTestUsers(): Promise<void> {
    const leftovers = this.page.getByRole('row').filter({ hasText: TEST_USER_PREFIX });
    for (let count = await leftovers.count(); count > 0; count = await leftovers.count()) {
      const email = (await leftovers.first().innerText()).match(/\S+@\S+/)?.[0];
      if (!email) break;
      await this.deleteUser(email);
    }
  }

  /** Deletes a test user if it still exists; never throws (used in cleanup). */
  async deleteIfPresent(email: string): Promise<void> {
    if (!email.startsWith(TEST_USER_PREFIX)) return; // only ever delete users the tests created
    try {
      await this.openUsersPage();
      if ((await this.row(email).count()) > 0) await this.deleteUser(email);
    } catch (error) {
      test.info().annotations.push({ type: 'cleanup', description: `Could not delete ${email}: ${error}` });
    }
  }

  async close(): Promise<void> {
    await this.page.context().close();
  }
}
