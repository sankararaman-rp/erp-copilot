import { expect, test, type Locator, type Page } from '@playwright/test';
import { PATHS, SELECTORS, TEST_IDS, TEXT, TIMEOUTS, isLockoutMessage } from './config';
import { failedAttempts } from './attempt-tracker';
import type { Credentials } from './test-data';

/**
 * dashboard - the login page went away (signed in)
 * error     - an error message is shown on the login page
 * none      - nothing happened within the time limit
 */
export type LoginOutcome = 'dashboard' | 'error' | 'none';

export interface LoginResult {
  outcome: LoginOutcome;
  message: string;
  /** Step where the attempt ended: 'email' = never reached the password step. */
  stage: 'email' | 'password';
}

export interface LoginOptions {
  via?: 'click' | 'enter';
  rememberMe?: boolean;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Two-step login page:
 *   step 1: Email -> "Continue with email"
 *   step 2: Password (+ Show, Keep me signed in, Forgot password?) -> "Sign in"
 */
export class LoginPage {
  readonly root: Locator;
  // step 1
  readonly email: Locator;
  readonly continueButton: Locator;
  readonly emailError: Locator;
  // step 2
  readonly password: Locator;
  readonly loginButton: Locator;
  readonly changeEmail: Locator;
  readonly rememberMe: Locator;
  readonly showPasswordToggle: Locator;
  readonly forgotPassword: Locator;
  readonly passwordError: Locator;
  readonly errorBanner: Locator;
  // other
  readonly roleSelector: Locator;
  /** Visible, non-empty error messages (email error, password error, banner). */
  readonly errors: Locator;

  constructor(readonly page: Page) {
    this.root = page.getByTestId(TEST_IDS.loginPage);
    this.email = page.getByTestId(TEST_IDS.emailInput);
    this.continueButton = page.getByTestId(TEST_IDS.continueWithEmail);
    this.emailError = page.getByTestId(TEST_IDS.emailError);
    this.password = page.getByTestId(TEST_IDS.passwordInput);
    this.loginButton = page.getByTestId(TEST_IDS.signIn);
    this.changeEmail = page.getByTestId(TEST_IDS.changeEmail);
    this.rememberMe = page.getByTestId(TEST_IDS.rememberMe);
    this.showPasswordToggle = page.getByTestId(TEST_IDS.showPassword);
    this.forgotPassword = page.getByTestId(TEST_IDS.forgotPassword);
    this.passwordError = page.getByTestId(TEST_IDS.passwordError);
    this.errorBanner = page.getByTestId(TEST_IDS.loginErrorBanner);
    this.roleSelector = page.locator(SELECTORS.roleSelector).first();
    this.errors = page.locator(SELECTORS.loginErrors).filter({ visible: true }).filter({ hasText: /\S/ });
  }

  /**
   * Opens the login page and waits for the email step. When the page is already on
   * #login, navigating there again changes nothing, so if the password step is still
   * showing, "Change" is clicked to get back to the email step.
   */
  async goto(): Promise<void> {
    await this.page.goto(PATHS.login);
    try {
      await expect(this.email.or(this.password)).toBeVisible({ timeout: TIMEOUTS.appWake });
    } catch {
      // Blank page (app did not start, e.g. while the site is rate-limiting): reload once.
      test.info().setTimeout(test.info().timeout + TIMEOUTS.appWake);
      await this.page.reload();
      await expect(this.email.or(this.password)).toBeVisible({ timeout: TIMEOUTS.appWake });
    }
    if (await this.password.isVisible()) await this.changeEmail.click();
    await expect(this.email).toBeVisible({ timeout: TIMEOUTS.loginOutcome });
  }

  async isOnLoginPage(): Promise<boolean> {
    return this.root.isVisible();
  }

  async expectOnLoginPage(): Promise<void> {
    await expect(this.root).toBeVisible({ timeout: TIMEOUTS.loginOutcome });
  }

  async errorText(): Promise<string> {
    return (await this.errors.allInnerTexts()).join(' | ').trim();
  }

  /** Step 1: types the email and continues (button click or Enter). */
  async submitEmail(email: string, via: 'click' | 'enter' = 'click'): Promise<void> {
    if (!(await this.email.isVisible())) await this.goto();
    await this.email.fill(email);
    if (via === 'enter') await this.email.press('Enter');
    else await this.continueButton.click();
  }

  /** Step 1 with a valid email; waits until the password step is shown. */
  async goToPasswordStep(email: string): Promise<void> {
    await this.submitEmail(email);
    await expect(this.password).toBeVisible({ timeout: TIMEOUTS.loginOutcome });
  }

  /** Step 2: types the password and signs in (button click or Enter). */
  async submitPassword(password: string, via: 'click' | 'enter' = 'click'): Promise<void> {
    await this.password.fill(password);
    if (via === 'enter') await this.password.press('Enter');
    else await this.loginButton.click();
  }

  /** Waits until the email step moved on to the password step, or showed an error. */
  private async waitForPasswordStep(): Promise<'password' | 'error' | 'none'> {
    const end = Date.now() + TIMEOUTS.loginOutcome;
    while (Date.now() < end) {
      if (await this.password.isVisible()) return 'password';
      if ((await this.errors.count()) > 0) return 'error';
      await sleep(250);
    }
    return 'none';
  }

  /** Waits until login either succeeded or showed an error. */
  async waitForOutcome(timeout = TIMEOUTS.loginOutcome): Promise<LoginOutcome> {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      if (!(await this.root.isVisible())) return 'dashboard';
      if ((await this.errors.count()) > 0) return 'error';
      await sleep(250);
    }
    return 'none';
  }

  /** Waits for the post-login "Loading the company database..." step to finish. */
  async waitForDashboardReady(): Promise<void> {
    await expect(this.root).toBeHidden({ timeout: TIMEOUTS.loginOutcome });
    await expect(this.page.getByText(TEXT.loadingDatabase).filter({ visible: true })).toHaveCount(0, {
      timeout: TIMEOUTS.loginOutcome,
    });
  }

  /** One raw login attempt through both steps; reports what happened. */
  async attemptLogin(email: string, password: string, options: LoginOptions = {}): Promise<LoginResult> {
    if (!(await this.email.isVisible())) await this.goto();
    await this.submitEmail(email, options.via);

    const step = await this.waitForPasswordStep();
    if (step !== 'password') {
      return { outcome: step === 'error' ? 'error' : 'none', message: await this.errorText(), stage: 'email' };
    }

    if (options.rememberMe !== undefined) await this.rememberMe.setChecked(options.rememberMe);
    await this.submitPassword(password, options.via);
    const outcome = await this.waitForOutcome();
    const message = outcome === 'error' ? await this.errorText() : '';
    return { outcome, message, stage: 'password' };
  }

  /**
   * Successful login. Retries when the site answers with a lockout or
   * "Too many requests" message left over from earlier tests.
   */
  async loginAs(user: Credentials, options: LoginOptions & { email?: string } = {}): Promise<void> {
    let last: LoginResult | undefined;
    for (let attempt = 1; attempt <= 4; attempt++) {
      last = await this.attemptLogin(options.email ?? user.email, user.password, options);
      if (last.outcome === 'dashboard') {
        await this.waitForDashboardReady();
        return;
      }
      if (!isLockoutMessage(last.message)) break;
      await this.waitOutLockout(last.message, attempt);
      await this.goto();
    }
    throw new Error(
      `Login did not reach the dashboard (step: ${last?.stage}, outcome: ${last?.outcome}, message: "${last?.message}")`,
    );
  }

  /**
   * Login that is expected to fail. Waits out the lockout first so the result is
   * the real "incorrect password" response, not a lockout message.
   */
  async loginExpectingFailure(email: string, password: string, options: LoginOptions = {}): Promise<LoginResult> {
    await failedAttempts.waitIfNeeded();
    let result = await this.attemptLogin(email, password, options);
    if (result.stage === 'password' && result.outcome === 'error') failedAttempts.record();

    for (let attempt = 1; attempt <= 3 && result.outcome === 'error' && isLockoutMessage(result.message); attempt++) {
      await this.waitOutLockout(result.message, attempt);
      await this.goto();
      result = await this.attemptLogin(email, password, options);
      if (result.stage === 'password' && result.outcome === 'error') failedAttempts.record();
    }
    return result;
  }

  /**
   * Waits out a lockout ("30-second lockout") or rate limit ("Too many requests"),
   * waiting longer on each retry, and gives the test the extra time it needs.
   */
  private async waitOutLockout(message: string, attempt: number): Promise<void> {
    const waitMs = TEXT.rateLimited.test(message) ? TIMEOUTS.rateLimitWait * attempt : TIMEOUTS.lockoutCooldown;
    test.info().setTimeout(test.info().timeout + waitMs + TIMEOUTS.loginOutcome);
    await sleep(waitMs);
    failedAttempts.reset();
  }
}
