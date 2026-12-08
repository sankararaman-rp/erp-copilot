import { test, expect, newCleanPage, observe, reopenBrowser } from '../support/fixtures';
import { failedAttempts } from '../support/attempt-tracker';
import { PATHS, TEXT, isLockoutMessage } from '../support/config';
import { LoginPage } from '../support/login.page';
import { DashboardPage } from '../support/dashboard.page';
import { trackPageErrors, trackServerErrors } from '../support/network';
import { saveTestCaseScreenshot } from '../support/screenshot';
import {
  ADMIN,
  INVALID_EMAILS,
  UNREGISTERED_EMAIL,
  WRONG_PASSWORD,
  escapeRegExp,
  swapCase,
} from '../support/test-data';

/** "Incorrect email or password. 2 attempts left before a 30-second lockout." -> "Incorrect email or password." */
const genericPart = (message: string) => message.replace(/\s*\d+ attempts? left\b.*$/i, '').trim();

test.describe('Admin Login', () => {
  test.beforeEach(async ({ loginPage }) => {
    await loginPage.goto();
  });

  // Screenshot of every test case result:
  // test-results/login/admin/screenshots/<browser>/test-case-login-admin-user-<TC number>.png
  test.afterEach(async ({ page }, testInfo) => {
    const invalidEmailIndex = INVALID_EMAILS.findIndex((email) => testInfo.title.endsWith(`"${email}"`));
    await saveTestCaseScreenshot(page, testInfo, {
      resultsFolder: 'test-results/login/admin',
      prefix: 'test-case-login-admin-user',
      variant: invalidEmailIndex >= 0 ? invalidEmailIndex + 1 : undefined, // TC_ADM_13 runs 5 times
    });
  });

  test('TC_ADM_01 - Login with valid admin credentials', async ({ loginPage, dashboard }) => {
    await loginPage.loginAs(ADMIN);

    await dashboard.expectAdminDashboard();
    await dashboard.expectIdentityShown(ADMIN, 'admin');
  });

  test('TC_ADM_02 - Admin dashboard shows admin-only features', async ({ page, loginPage, dashboard }) => {
    const pageErrors = trackPageErrors(page);
    const serverErrors = trackServerErrors(page);
    await loginPage.loginAs(ADMIN);
    await dashboard.expectAdminDashboard();

    const links = await dashboard.adminOnlyFeatures.evaluateAll((els) =>
      els.map((el) => ({ href: el.getAttribute('href') ?? '', name: (el as HTMLElement).innerText.trim() })),
    );
    expect(links.length, 'admin console links are visible').toBeGreaterThan(0);

    for (const { href, name } of links) {
      await page.locator(`a[href="${href}"]`).filter({ visible: true }).first().click();
      await expect(page, `"${name}" opens`).toHaveURL(new RegExp(`${escapeRegExp(href)}$`));
      await expect(page.getByRole('main'), `"${name}" opens without errors`).not.toContainText(TEXT.pageBroken);
    }
    expect(pageErrors, 'no JavaScript errors while opening admin features').toEqual([]);
    expect(serverErrors, 'no 5xx responses while opening admin features').toEqual([]);
  });

  test('TC_ADM_03 - Admin login using Enter key', async ({ loginPage, dashboard }) => {
    await loginPage.loginAs(ADMIN, { via: 'enter' });

    await dashboard.expectAdminDashboard();
  });

  test('TC_ADM_04 - Admin email is not case-sensitive', async ({ loginPage, dashboard }) => {
    await loginPage.loginAs(ADMIN, { email: ADMIN.email.toUpperCase() });

    await dashboard.expectAdminDashboard();
  });

  test('TC_ADM_05 - Admin email with leading / trailing spaces', async ({ page, loginPage, dashboard }) => {
    const serverErrors = trackServerErrors(page);
    await failedAttempts.waitIfNeeded();

    const result = await loginPage.attemptLogin(`  ${ADMIN.email}  `, ADMIN.password);

    if (result.outcome === 'dashboard') {
      await loginPage.waitForDashboardReady();
      await dashboard.expectAdminDashboard();
    } else {
      observe(`Spaces were not trimmed; step "${result.stage}", message "${result.message}"`);
      expect(result.outcome, 'a clear validation message is shown').toBe('error');
      expect(result.message).not.toMatch(TEXT.technicalError);
    }
    expect(serverErrors, 'no server error').toEqual([]);
  });

  test('TC_ADM_06 - Valid admin email with wrong password', async ({ loginPage }) => {
    const result = await loginPage.loginExpectingFailure(ADMIN.email, WRONG_PASSWORD);

    expect(result.outcome).toBe('error');
    expect(result.message).toMatch(TEXT.invalidCredentials);
    await loginPage.expectOnLoginPage();
    await expect(loginPage.password, 'password field is cleared').toHaveValue('');
  });

  test('TC_ADM_07 - Admin password is case-sensitive', async ({ loginPage }) => {
    const changedCase = swapCase(ADMIN.password);
    test.skip(changedCase === ADMIN.password, 'Admin password has no letters to change case of');

    const result = await loginPage.loginExpectingFailure(ADMIN.email, changedCase);

    expect(result.outcome).toBe('error');
    expect(result.message).toMatch(TEXT.invalidCredentials);
    await loginPage.expectOnLoginPage();
  });

  test('TC_ADM_08 - Admin password with extra trailing space', async ({ loginPage }) => {
    const result = await loginPage.loginExpectingFailure(ADMIN.email, `${ADMIN.password} `);

    expect(result.outcome, 'password must not be trimmed').toBe('error');
    expect(result.message).toMatch(TEXT.invalidCredentials);
    await loginPage.expectOnLoginPage();
  });

  test(
    'TC_ADM_09 - Login with unregistered email',
    {
      annotation: {
        type: 'retest',
        description: 'BUG-01 (bug-reports/login-admin-bug-report.md) - fixed in the app; this test confirms the fix',
      },
    },
    async ({ loginPage }) => {
      const wrongPassword = await loginPage.loginExpectingFailure(ADMIN.email, WRONG_PASSWORD);
      await loginPage.goto();
      const unregistered = await loginPage.loginExpectingFailure(UNREGISTERED_EMAIL, WRONG_PASSWORD);

      expect(unregistered.outcome).toBe('error');
      await loginPage.expectOnLoginPage();
      // Must not reveal that the email does not exist: same step, same generic error.
      // Failed attempts are counted per email, so the "N attempts left before a 30-second lockout"
      // part can differ between the two emails; only the error itself is compared.
      expect(unregistered.stage, 'unknown email goes on to the password step').toBe('password');
      expect(genericPart(unregistered.message), 'same generic error as a wrong password').toBe(
        genericPart(wrongPassword.message),
      );
    },
  );

  test('TC_ADM_10 - Email field blank', async ({ loginPage }) => {
    await loginPage.submitEmail('');

    await expect(loginPage.emailError).toHaveText(TEXT.required);
    await expect(loginPage.email).toHaveAttribute('aria-invalid', 'true');
    await expect(loginPage.password, 'login is not attempted').toBeHidden();
    await loginPage.expectOnLoginPage();
  });

  test('TC_ADM_11 - Password field blank', async ({ loginPage }) => {
    await loginPage.goToPasswordStep(ADMIN.email);

    await loginPage.submitPassword('');

    await expect(loginPage.passwordError).toHaveText(TEXT.required);
    await expect(loginPage.password).toHaveAttribute('aria-invalid', 'true');
    await loginPage.expectOnLoginPage();
  });

  test('TC_ADM_12 - Both fields blank', async ({ loginPage }) => {
    // Two-step login: the password field only appears after a valid email, so a blank
    // email is stopped at step 1 and the password step is never reached.
    await loginPage.submitEmail('');

    await expect(loginPage.emailError).toHaveText(TEXT.required);
    await expect(loginPage.password, 'login is not attempted').toBeHidden();
    await loginPage.expectOnLoginPage();

    // And with the password left blank on step 2:
    await loginPage.goToPasswordStep(ADMIN.email);
    await loginPage.submitPassword('');
    await expect(loginPage.passwordError).toHaveText(TEXT.required);
  });

  for (const invalidEmail of INVALID_EMAILS) {
    test(`TC_ADM_13 - Invalid email format: "${invalidEmail}"`, async ({ loginPage }) => {
      await loginPage.submitEmail(invalidEmail);

      await expect(loginPage.emailError).toHaveText(TEXT.invalidEmail);
      await expect(loginPage.password, 'login is not attempted').toBeHidden();
      await loginPage.expectOnLoginPage();
    });
  }

  test('TC_ADM_14 - Admin logout', async ({ loginPage, dashboard }) => {
    await loginPage.loginAs(ADMIN);
    await dashboard.expectAdminDashboard();

    await dashboard.logout();

    await loginPage.expectOnLoginPage();
  });

  test('TC_ADM_15 - Browser Back after admin logout', async ({ page, loginPage, dashboard }) => {
    await loginPage.loginAs(ADMIN);
    await dashboard.expectAdminDashboard();
    await dashboard.logout();

    await page.goBack();
    await page.waitForLoadState('domcontentloaded');

    await loginPage.expectOnLoginPage();
    await dashboard.expectNoAdminFeatures();
  });

  test('TC_ADM_16 - Admin session persists on page refresh', async ({ page, loginPage, dashboard }) => {
    await loginPage.loginAs(ADMIN);
    await dashboard.expectAdminDashboard();

    await page.reload();
    await loginPage.waitForDashboardReady();

    await dashboard.expectAdminDashboard();
  });

  test('TC_ADM_17 - Open admin page URL without logging in', async ({ page, loginPage, dashboard }) => {
    // Each test starts in a fresh browser context, so this page has never logged in.
    await page.goto(PATHS.adminDashboard);
    await page.reload();

    await loginPage.expectOnLoginPage();
    await dashboard.expectNoAdminFeatures();
  });

  test('TC_ADM_18 - Logged-in admin opens the login page again', async ({ page, loginPage, dashboard }) => {
    await loginPage.loginAs(ADMIN);
    await dashboard.expectAdminDashboard();

    await page.goto(PATHS.login);
    await page.reload();
    await loginPage.waitForDashboardReady();

    await dashboard.expectAdminDashboard();
  });

  test('TC_ADM_19 - Repeated failed login attempts (admin)', async ({ loginPage }) => {
    test.setTimeout(300_000);
    await failedAttempts.cooldown();

    const messages: string[] = [];
    for (let i = 1; i <= 5; i++) {
      const result = await loginPage.attemptLogin(ADMIN.email, WRONG_PASSWORD);
      if (result.outcome === 'error') failedAttempts.record();
      messages.push(`attempt ${i}: ${result.message}`);
    }

    if (!messages.some((m) => isLockoutMessage(m))) {
      observe('No lockout / cooldown / captcha after 5 wrong passwords - no brute-force protection');
    }
    test.info().attach('messages per attempt', { body: messages.join('\n'), contentType: 'text/plain' });
    await loginPage.expectOnLoginPage();

    await failedAttempts.fullCooldown(); // let the lock expire for the next tests
  });

  test('TC_ADM_20 - Correct password after a few failed attempts', async ({ loginPage, dashboard }) => {
    await failedAttempts.cooldown();
    for (let i = 0; i < 2; i++) {
      const result = await loginPage.loginExpectingFailure(ADMIN.email, WRONG_PASSWORD);
      expect(result.outcome).toBe('error');
    }

    // Correct password on the same page, without reloading.
    await loginPage.submitPassword(ADMIN.password);
    expect(await loginPage.waitForOutcome()).toBe('dashboard');
    await loginPage.waitForDashboardReady();

    await dashboard.expectAdminDashboard();
    await expect(loginPage.errors, 'old error message is cleared').toHaveCount(0);
  });

  test('TC_ADM_21 - Remember me (if present) - admin', async ({ browser, page, loginPage }) => {
    // "Keep me signed in" is on the password step.
    await loginPage.goToPasswordStep(ADMIN.email);
    test.skip(!(await loginPage.rememberMe.isVisible()), 'No "Keep me signed in" checkbox on the login page');
    await loginPage.goto();

    // Ticked: admin stays logged in (or the email is pre-filled) after reopening the browser.
    await loginPage.loginAs(ADMIN, { rememberMe: true });
    const reopenedTicked = await reopenBrowser(browser, page.context());
    // "Close the browser and reopen the site": open the site root, as a user would.
    await reopenedTicked.goto(PATHS.home);
    const tickedLogin = new LoginPage(reopenedTicked);
    const tickedDashboard = new DashboardPage(reopenedTicked);
    // Wait until the app has decided: login page or admin dashboard.
    await expect(tickedLogin.email.or(tickedDashboard.adminLogout)).toBeVisible({ timeout: 60_000 });
    if (await tickedLogin.email.isVisible()) {
      await expect(tickedLogin.email, 'still signed in, or at least email pre-filled').toHaveValue(
        new RegExp(escapeRegExp(ADMIN.email), 'i'),
      );
    } else {
      await tickedDashboard.expectAdminDashboard();
    }
    await reopenedTicked.context().close();

    // Unticked: admin must log in again.
    const fresh = await newCleanPage(browser);
    const freshLogin = new LoginPage(fresh);
    await freshLogin.goto();
    await freshLogin.loginAs(ADMIN, { rememberMe: false });
    const reopenedUnticked = await reopenBrowser(browser, fresh.context());
    await reopenedUnticked.goto(PATHS.home);
    await new LoginPage(reopenedUnticked).expectOnLoginPage();
    await reopenedUnticked.context().close();
    await fresh.context().close();
  });
});
