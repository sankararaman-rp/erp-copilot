import { test, expect, observe, reopenBrowser } from '../support/fixtures';
import { failedAttempts } from '../support/attempt-tracker';
import { PATHS, TEXT, isLockoutMessage } from '../support/config';
import { LoginPage } from '../support/login.page';
import { DashboardPage } from '../support/dashboard.page';
import {
  ADMIN,
  USER,
  WRONG_PASSWORD,
  escapeRegExp,
  swapCase,
} from '../support/test-data';
import { saveTestCaseScreenshot } from '../support/screenshot';
import { UsersAdmin } from '../support/users-admin';

/** Invalid email formats for TC_USR_11 (runs once per value). */
const USER_INVALID_EMAILS = ['user.test.com', 'user@'];

test.describe('User Login', () => {
  test.beforeEach(async ({ loginPage }) => {
    await loginPage.goto();
  });

  // Screenshot of every test case result:
  // test-results/login/normal-user/screenshots/<browser>/test-case-login-normal-user-<TC number>.png
  test.afterEach(async ({ page }, testInfo) => {
    const invalidEmailIndex = USER_INVALID_EMAILS.findIndex((email) => testInfo.title.endsWith(`"${email}"`));
    await saveTestCaseScreenshot(page, testInfo, {
      resultsFolder: 'test-results/login/normal-user',
      prefix: 'test-case-login-normal-user',
      variant: invalidEmailIndex >= 0 ? invalidEmailIndex + 1 : undefined, // TC_USR_11 runs 2 times
    });
  });

  test('TC_USR_01 - Login with valid normal user credentials', async ({ loginPage, dashboard }) => {
    await loginPage.loginAs(USER);

    await dashboard.expectUserDashboard();
    await dashboard.expectIdentityShown(USER, 'user');
  });

  test('TC_USR_02 - User dashboard hides admin-only features', async ({ loginPage, dashboard }) => {
    await loginPage.loginAs(USER);

    await dashboard.expectUserDashboard();
    await dashboard.expectNoAdminFeatures();
  });

  test('TC_USR_03 - Normal user opens admin page URL directly', async ({ page, loginPage, dashboard }) => {
    await loginPage.loginAs(USER);
    await dashboard.expectUserDashboard();

    await page.goto(PATHS.adminDashboard);
    await page.reload();
    await loginPage.waitForDashboardReady();

    await dashboard.expectNoAdminFeatures();
    const redirected = !page.url().includes('#admin');
    if (!redirected) await expect(dashboard.accessDenied.first(), 'access denied message').toBeVisible();
  });

  test('TC_USR_04 - User login using Enter key', async ({ loginPage, dashboard }) => {
    await loginPage.loginAs(USER, { via: 'enter' });

    await dashboard.expectUserDashboard();
  });

  test('TC_USR_05 - User email is not case-sensitive', async ({ loginPage, dashboard }) => {
    await loginPage.loginAs(USER, { email: USER.email.toUpperCase() });

    await dashboard.expectUserDashboard();
  });

  test('TC_USR_06 - Valid user email with wrong password', async ({ loginPage }) => {
    const result = await loginPage.loginExpectingFailure(USER.email, WRONG_PASSWORD);

    expect(result.outcome).toBe('error');
    expect(result.message).toMatch(TEXT.invalidCredentials);
    await loginPage.expectOnLoginPage();
  });

  test('TC_USR_07 - User password is case-sensitive', async ({ loginPage }) => {
    const changedCase = swapCase(USER.password);
    test.skip(changedCase === USER.password, 'User password has no letters to change case of');

    const result = await loginPage.loginExpectingFailure(USER.email, changedCase);

    expect(result.outcome).toBe('error');
    expect(result.message).toMatch(TEXT.invalidCredentials);
    await loginPage.expectOnLoginPage();
  });

  test('TC_USR_08 - User email with admin password', async ({ loginPage }) => {
    test.skip(USER.password === ADMIN.password, 'User and admin have the same password in .env');

    const result = await loginPage.loginExpectingFailure(USER.email, ADMIN.password);

    expect(result.outcome, 'passwords are not shared across accounts').toBe('error');
    expect(result.message).toMatch(TEXT.invalidCredentials);
    await loginPage.expectOnLoginPage();
  });

  test('TC_USR_09 - User email blank', async ({ loginPage }) => {
    await loginPage.submitEmail('');

    await expect(loginPage.emailError).toHaveText(TEXT.required);
    await expect(loginPage.password, 'login is not attempted').toBeHidden();
    await loginPage.expectOnLoginPage();
  });

  test('TC_USR_10 - User password blank', async ({ loginPage }) => {
    await loginPage.goToPasswordStep(USER.email);

    await loginPage.submitPassword('');

    await expect(loginPage.passwordError).toHaveText(TEXT.required);
    await loginPage.expectOnLoginPage();
  });

  for (const invalidEmail of USER_INVALID_EMAILS) {
    test(`TC_USR_11 - User email in invalid format: "${invalidEmail}"`, async ({ loginPage }) => {
      await loginPage.submitEmail(invalidEmail);

      await expect(loginPage.emailError).toHaveText(TEXT.invalidEmail);
      await expect(loginPage.password, 'login is not attempted').toBeHidden();
      await loginPage.expectOnLoginPage();
    });
  }

  /*
   * TC_USR_12 - TC_USR_15: the admin from .env prepares each account through the admin console
   * (Users page) in a separate browser window, then the test signs in with it on the main page.
   * Test users are named pw.auto.<case>.<timestamp>@example.com and deleted again afterwards.
   */
  test.describe('User life-cycle (accounts prepared by admin)', () => {
    // Each test signs in twice (admin + user) and changes data, so allow more time.
    test.describe.configure({ timeout: 240_000 });
    let admin: UsersAdmin;
    const created: string[] = [];

    test.beforeEach(async ({ browser }) => {
      admin = await UsersAdmin.open(browser);
      await admin.deleteLeftoverTestUsers(); // from earlier runs that stopped half-way
    });

    test.afterEach(async () => {
      for (const email of created.splice(0)) await admin.deleteIfPresent(email);
      await admin.close();
    });

    test('TC_USR_12 - Newly created user can log in', async ({ loginPage, dashboard }) => {
      const newUser = await admin.createUser('new');
      created.push(newUser.email);

      await loginPage.loginAs(newUser);

      await dashboard.expectUserDashboard();
    });

    test('TC_USR_13 - Deactivated / disabled user cannot log in', async ({ loginPage }) => {
      const user = await admin.createUser('suspended');
      created.push(user.email);
      await admin.suspendUser(user.email);

      const result = await loginPage.loginExpectingFailure(user.email, user.password);

      expect(result.outcome, 'login is blocked').toBe('error');
      expect(result.message, 'clear "account inactive" message').toMatch(TEXT.inactiveAccount);
      await loginPage.expectOnLoginPage();
    });

    test(
      'TC_USR_14 - Deleted user cannot log in',
      {
        annotation: {
          type: 'bug',
          description:
            'BUG-01 (bug-reports/login-admin-bug-report.md): deleted user gets "We couldn’t find an account with that email." instead of the generic invalid-credentials error - remove test.fail() once fixed',
        },
      },
      async ({ loginPage }) => {
        const user = await admin.createUser('deleted');
        await admin.deleteUser(user.email);

        const result = await loginPage.loginExpectingFailure(user.email, user.password);

        expect(result.outcome, 'login fails').toBe('error');
        await loginPage.expectOnLoginPage();
        // Known app bug (same root cause as TC_ADM_09): only this check is expected to fail.
        test.fail();
        expect(result.message, 'generic invalid credentials error').toMatch(TEXT.invalidCredentials);
      },
    );

    test('TC_USR_15 - Login after password change', async ({ loginPage, dashboard }) => {
      const user = await admin.createUser('pwchange');
      created.push(user.email);
      // Admin "Reset password" changes the password to a temporary one.
      const newPassword = await admin.resetPassword(user.email);

      const oldResult = await loginPage.loginExpectingFailure(user.email, user.password);
      expect(oldResult.outcome, 'old password fails').toBe('error');
      expect(oldResult.message).toMatch(TEXT.invalidCredentials);

      await loginPage.goto();
      await loginPage.loginAs({ email: user.email, password: newPassword });
      await dashboard.expectUserDashboard();
    });
  });

  test('TC_USR_16 - User logout', async ({ loginPage, dashboard }) => {
    await loginPage.loginAs(USER);
    await dashboard.expectUserDashboard();

    await dashboard.logout();

    await loginPage.expectOnLoginPage();
  });

  test('TC_USR_17 - Browser Back after user logout', async ({ page, loginPage, dashboard }) => {
    await loginPage.loginAs(USER);
    await dashboard.expectUserDashboard();
    await dashboard.logout();

    await page.goBack();
    await page.waitForLoadState('domcontentloaded');

    await loginPage.expectOnLoginPage();
    await expect(dashboard.userMenu).toBeHidden();
  });

  test('TC_USR_18 - User session persists on refresh', async ({ page, loginPage, dashboard }) => {
    await loginPage.loginAs(USER);
    await dashboard.expectUserDashboard();

    await page.reload();
    await loginPage.waitForDashboardReady();

    await dashboard.expectUserDashboard();
  });

  test('TC_USR_19 - Repeated failed login attempts (user)', async ({ loginPage }) => {
    test.setTimeout(300_000);
    await failedAttempts.cooldown();

    const messages: string[] = [];
    for (let i = 1; i <= 5; i++) {
      const result = await loginPage.attemptLogin(USER.email, WRONG_PASSWORD);
      if (result.outcome === 'error') failedAttempts.record();
      messages.push(`attempt ${i}: ${result.message}`);
    }

    if (!messages.some((m) => isLockoutMessage(m))) {
      observe('No lockout / cooldown / captcha after 5 wrong passwords - no brute-force protection');
    }
    test.info().attach('messages per attempt', { body: messages.join('\n'), contentType: 'text/plain' });
    await loginPage.expectOnLoginPage();

    await failedAttempts.fullCooldown();
  });

  test('TC_USR_20 - Remember me (if present) - user', async ({ browser, page, loginPage }) => {
    await loginPage.goToPasswordStep(USER.email);
    test.skip(!(await loginPage.rememberMe.isVisible()), 'No "Keep me signed in" checkbox on the login page');
    await loginPage.goto();

    await loginPage.loginAs(USER, { rememberMe: true });
    const reopened = await reopenBrowser(browser, page.context());
    // "Close and reopen the browser": open the site root, as a user would.
    await reopened.goto(PATHS.home);

    const reopenedLogin = new LoginPage(reopened);
    const reopenedDashboard = new DashboardPage(reopened);
    // Wait until the app has decided: login page or user dashboard.
    await expect(reopenedLogin.email.or(reopenedDashboard.userMenu)).toBeVisible({ timeout: 60_000 });
    if (await reopenedLogin.email.isVisible()) {
      await expect(reopenedLogin.email, 'still signed in, or at least email pre-filled').toHaveValue(
        new RegExp(escapeRegExp(USER.email), 'i'),
      );
    } else {
      await reopenedDashboard.expectUserDashboard();
    }
    await reopened.context().close();
  });
});
