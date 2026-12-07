import type { Locator, Page } from '@playwright/test';
import { test, expect, observe } from './support/fixtures';
import { failedAttempts } from './support/attempt-tracker';
import { TEST_IDS, TEXT } from './support/config';
import { trackServerErrors } from './support/network';
import { ADMIN, USER, WRONG_PASSWORD } from './support/test-data';

/** Common misspellings to catch on the login page (TC_UI_02). */
const COMMON_TYPOS =
  /\b(emial|e-mial|emai|pasword|passowrd|passwrod|pssword|lgoin|loign|logn|sigin|singin|usrname|usernmae|remeber|rember|forgt|forgott|fogot|recieve|adress|acount|pleae|plese|invlaid|incorect|contine|continiue)\b/i;

/** Presses Tab until one of the given elements has focus; returns the names in the order they got it. */
async function tabOrder(page: Page, elements: [string, Locator][], maxTabs = 25): Promise<string[]> {
  const order: string[] = [];
  for (let i = 0; i < maxTabs && order.length < elements.length; i++) {
    await page.keyboard.press('Tab');
    for (const [name, locator] of elements) {
      if (order.includes(name)) continue;
      if (await locator.evaluate((el) => el === document.activeElement)) order.push(name);
    }
  }
  return order;
}

/** All visible texts of the page: labels, buttons, links, placeholders. */
async function pageTexts(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    document.querySelectorAll('label, button, a, h1, h2, h3, p, span').forEach((el) => {
      const text = (el as HTMLElement).innerText?.trim();
      if (text) out.push(text);
    });
    document.querySelectorAll('input').forEach((input) => {
      if (input.placeholder) out.push(input.placeholder);
      const aria = input.getAttribute('aria-label');
      if (aria) out.push(aria);
    });
    return [...new Set(out)];
  });
}

test.describe('UI / Usability', () => {
  test.beforeEach(async ({ loginPage }) => {
    await loginPage.goto();
  });

  test('TC_UI_01 - Login page loads with all elements', async ({ page, loginPage }) => {
    await expect(page.locator('body'), 'app name is shown').toContainText(TEXT.appName);
    await expect(loginPage.email).toBeVisible();
    await expect(loginPage.continueButton).toBeVisible();

    // Password step
    await loginPage.goToPasswordStep(ADMIN.email);
    await expect(loginPage.password).toBeVisible();
    await expect(loginPage.loginButton).toBeVisible();
    await expect(loginPage.forgotPassword).toBeVisible();
  });

  test('TC_UI_02 - Labels, placeholders and spelling', async ({ page, loginPage }) => {
    const emailStep = await pageTexts(page);
    await loginPage.goToPasswordStep(ADMIN.email);
    const passwordStep = await pageTexts(page);
    const texts = [...new Set([...emailStep, ...passwordStep])];
    test.info().attach('page texts (review manually)', { body: texts.join('\n'), contentType: 'text/plain' });

    expect(emailStep.join(' '), 'Email field is labelled').toMatch(/e-?mail/i);
    expect(passwordStep.join(' '), 'Password field is labelled').toMatch(/password/i);
    expect(texts.filter((text) => COMMON_TYPOS.test(text)), 'no spelling mistakes').toEqual([]);
  });

  test('TC_UI_03 - Cursor focus on page load', async ({ loginPage }) => {
    await expect(loginPage.email).toBeFocused();
  });

  test('TC_UI_04 - Password is masked', async ({ loginPage }) => {
    await loginPage.goToPasswordStep(ADMIN.email);
    await loginPage.password.fill('MySecret123');

    await expect(loginPage.password).toHaveAttribute('type', 'password');
  });

  test('TC_UI_05 - Show / hide password toggle (if present)', async ({ loginPage }) => {
    await loginPage.goToPasswordStep(ADMIN.email);
    test.skip(!(await loginPage.showPasswordToggle.isVisible()), 'No show/hide password toggle');
    await loginPage.password.fill('MySecret123');

    await loginPage.showPasswordToggle.click();
    await expect(loginPage.password, 'first click shows plain text').toHaveAttribute('type', 'text');

    await loginPage.showPasswordToggle.click();
    await expect(loginPage.password, 'second click masks it again').toHaveAttribute('type', 'password');
  });

  test('TC_UI_06 - Tab order', async ({ page, loginPage }) => {
    // Step 1: Email > Continue with email
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    const emailStep = await tabOrder(page, [
      ['Email', loginPage.email],
      ['Continue with email', loginPage.continueButton],
    ]);

    // Step 2: Password > Show/Hide > Keep me signed in > Forgot password / Sign in
    await loginPage.goToPasswordStep(ADMIN.email);
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    const passwordStep = await tabOrder(page, [
      ['Password', loginPage.password],
      ['Show/Hide', loginPage.showPasswordToggle],
      ['Remember me', loginPage.rememberMe],
      ['Login', loginPage.loginButton],
      ['Forgot password', loginPage.forgotPassword],
    ]);
    test.info().attach('focus order', {
      body: `Step 1: ${emailStep.join(' > ')}\nStep 2: ${passwordStep.join(' > ')}`,
      contentType: 'text/plain',
    });

    expect(emailStep, 'step 1 focus order').toEqual(['Email', 'Continue with email']);
    expect(passwordStep, 'every control on step 2 is reachable with Tab').toHaveLength(5);
    expect(passwordStep.slice(0, 3), 'Password > Show/Hide > Remember me').toEqual(['Password', 'Show/Hide', 'Remember me']);
    expect(passwordStep.indexOf('Password')).toBeLessThan(passwordStep.indexOf('Login'));
  });

  test('TC_UI_07 - Double-click on Login button', async ({ page, loginPage, dashboard }) => {
    await failedAttempts.cooldown();
    await loginPage.goToPasswordStep(ADMIN.email);
    await loginPage.password.fill(ADMIN.password);

    await loginPage.loginButton.dblclick();
    expect(await loginPage.waitForOutcome()).toBe('dashboard');
    await loginPage.waitForDashboardReady();

    await dashboard.expectAdminDashboard();
    const signedInToasts = page.getByTestId(TEST_IDS.toastContainer).getByText(TEXT.signedInToast);
    expect(await signedInToasts.count(), 'only one login happens').toBeLessThanOrEqual(1);
    await expect(loginPage.errors, 'no duplicate errors').toHaveCount(0);
  });

  test('TC_UI_08 - Error message clears on retry', async ({ loginPage, dashboard }) => {
    const failed = await loginPage.loginExpectingFailure(ADMIN.email, WRONG_PASSWORD);
    expect(failed.outcome, 'pre-condition: an error message is showing').toBe('error');

    await loginPage.password.pressSequentially('x');
    await expect.soft(loginPage.errors, 'error goes away when the user starts typing').toHaveCount(0);

    await loginPage.submitPassword(ADMIN.password);
    expect(await loginPage.waitForOutcome()).toBe('dashboard');
    await loginPage.waitForDashboardReady();
    await dashboard.expectAdminDashboard();
    await expect(loginPage.errors, 'no stale error on the dashboard').toHaveCount(0);
  });

  test('TC_UI_09 - Error messages are user-friendly', async ({ loginPage }) => {
    const messages: string[] = [];

    await loginPage.submitEmail(''); // blank email
    await expect(loginPage.emailError).toHaveText(/\S/);
    messages.push(await loginPage.errorText());

    await loginPage.submitEmail('admin@'); // invalid format
    await expect(loginPage.emailError).toHaveText(TEXT.invalidEmail);
    messages.push(await loginPage.errorText());

    await loginPage.goToPasswordStep(ADMIN.email); // blank password
    await loginPage.submitPassword('');
    await expect(loginPage.passwordError).toHaveText(/\S/);
    messages.push(await loginPage.errorText());

    await loginPage.goto(); // wrong password
    messages.push((await loginPage.loginExpectingFailure(ADMIN.email, WRONG_PASSWORD)).message);

    test.info().attach('error messages', { body: messages.join('\n'), contentType: 'text/plain' });
    for (const message of messages) {
      expect(message, 'error is shown').not.toBe('');
      expect(message, 'no stack trace / code / technical text').not.toMatch(TEXT.technicalError);
    }
  });

  test('TC_UI_10 - Forgot password link (if present)', async ({ page, loginPage }) => {
    await loginPage.goToPasswordStep(ADMIN.email);
    test.skip(!(await loginPage.forgotPassword.isVisible()), 'No "Forgot password" link');
    const before = page.url();

    await loginPage.forgotPassword.click();

    await expect
      .poll(
        async () =>
          page.url() !== before ||
          (await page.getByText(/reset|recover|send.*link/i).filter({ visible: true }).count()) > 0,
        { message: 'reset password page / form opens' },
      )
      .toBe(true);
  });

  test('TC_UI_11 - Mobile / small screen layout', async ({ page, loginPage }) => {
    await page.setViewportSize({ width: 375, height: 667 });
    await loginPage.goto();

    const hasHorizontalScroll = () =>
      page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
    expect(await hasHorizontalScroll(), 'no horizontal scroll (email step)').toBe(false);
    for (const element of [loginPage.email, loginPage.continueButton]) {
      await element.scrollIntoViewIfNeeded();
      await expect(element).toBeInViewport();
    }

    await loginPage.goToPasswordStep(ADMIN.email);
    expect(await hasHorizontalScroll(), 'no horizontal scroll (password step)').toBe(false);
    for (const element of [loginPage.password, loginPage.loginButton]) {
      await element.scrollIntoViewIfNeeded();
      await expect(element).toBeInViewport();
    }
    await loginPage.password.fill('abc');
    await expect(loginPage.password).toHaveValue('abc');
  });

  test('TC_UI_12 - Browser zoom 200%', async ({ page, loginPage }) => {
    // 200% zoom on a 1280x720 window gives the page a 640x360 CSS viewport.
    await page.setViewportSize({ width: 640, height: 360 });
    await loginPage.goto();

    for (const element of [loginPage.email, loginPage.continueButton]) {
      await element.scrollIntoViewIfNeeded();
      await expect(element).toBeInViewport();
    }
    await loginPage.goToPasswordStep(ADMIN.email);
    for (const element of [loginPage.password, loginPage.loginButton]) {
      await element.scrollIntoViewIfNeeded();
      await expect(element).toBeInViewport();
    }
  });

  test('TC_UI_13 - Copy / paste in password field', async ({ loginPage }) => {
    // Paste INTO the password field: copy the email text, continue, paste it as the password.
    await loginPage.email.fill(ADMIN.email);
    await loginPage.email.press('ControlOrMeta+A');
    await loginPage.email.press('ControlOrMeta+C');
    await loginPage.continueButton.click();
    await expect(loginPage.password).toBeVisible();
    await loginPage.password.click();
    await loginPage.password.press('ControlOrMeta+V');
    await expect(loginPage.password, 'paste into the password field works').toHaveValue(ADMIN.email);

    // Copy FROM the password field must not work: copy it, go back, paste into the email field.
    const secret = 'Secret#123';
    await loginPage.password.fill(secret);
    await loginPage.password.press('ControlOrMeta+A');
    await loginPage.password.press('ControlOrMeta+C');
    await loginPage.changeEmail.click();
    await loginPage.email.fill('');
    await loginPage.email.press('ControlOrMeta+V');
    await expect(loginPage.email, 'copy from the password field is blocked').not.toHaveValue(secret);
  });

  test('TC_UI_14 - Browser autofill / saved password', async ({ loginPage, dashboard }) => {
    // Playwright cannot drive the browser's password manager; check the fields allow autofill,
    // then log in with the values a password manager would fill in.
    await expect.soft(loginPage.email).toHaveAttribute('autocomplete', 'username');
    await loginPage.goToPasswordStep(ADMIN.email);
    await expect.soft(loginPage.password).toHaveAttribute('autocomplete', 'current-password');

    await loginPage.goto();
    await loginPage.loginAs(ADMIN);
    await dashboard.expectAdminDashboard();
  });

  test('TC_UI_15 - Maximum length of fields', async ({ page, loginPage }) => {
    const serverErrors = trackServerErrors(page);
    const longEmail = `${'a'.repeat(250)}@test.com`;

    // Long email
    const emailResult = await loginPage.loginExpectingFailure(longEmail, 'p'.repeat(300));
    const emailLength = (await loginPage.email.inputValue()).length;
    expect(emailLength < longEmail.length || emailResult.outcome === 'error', 'input is limited or validated').toBe(
      true,
    );
    expect(emailResult.outcome).not.toBe('dashboard');
    expect(emailResult.message).not.toMatch(TEXT.technicalError);

    // Long password for a real account
    await loginPage.goto();
    const pwResult = await loginPage.loginExpectingFailure(ADMIN.email, 'p'.repeat(300));
    expect(pwResult.outcome).toBe('error');
    expect(pwResult.message).not.toMatch(TEXT.technicalError);

    expect(serverErrors, 'no crash / server error').toEqual([]);
    await loginPage.expectOnLoginPage();
  });

  test('TC_UI_16 - Cross-browser check', async ({ browserName, loginPage, dashboard }) => {
    // Runs once per browser project in playwright.config.ts (chromium, safari).
    test.info().annotations.push({ type: 'browser', description: browserName });

    await loginPage.loginAs(ADMIN); // TC_ADM_01
    await dashboard.expectAdminDashboard();
    await dashboard.logout();

    await loginPage.loginAs(USER); // TC_USR_01
    await dashboard.expectUserDashboard();
  });

  test('TC_UI_17 - Keyboard-only login', async ({ page, loginPage, dashboard }) => {
    const tabTo = async (target: Locator) => {
      for (let i = 0; i < 15 && !(await target.evaluate((el) => el === document.activeElement)); i++) {
        await page.keyboard.press('Tab');
      }
      await expect(target).toBeFocused();
    };

    await tabTo(loginPage.email);
    await page.keyboard.type(ADMIN.email);
    await page.keyboard.press('Enter');
    await expect(loginPage.password).toBeVisible();

    await tabTo(loginPage.password);
    await page.keyboard.type(ADMIN.password);
    await page.keyboard.press('Enter');

    expect(await loginPage.waitForOutcome()).toBe('dashboard');
    await loginPage.waitForDashboardReady();
    await dashboard.expectAdminDashboard();
  });

  test('TC_UI_18 - Browser tab title', async ({ page }) => {
    await expect(page).toHaveTitle(/ERP Consultant Copilot/);
    observe(`Tab title: "${await page.title()}"`);
  });
});
