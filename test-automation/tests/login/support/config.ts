/**
 * Central place for everything that depends on how the app is built:
 * URLs, selectors (data-testid values) and the wording of messages.
 * Taken from https://erp-consultant-copilot.onrender.com/.
 *
 * Login is a TWO-STEP flow:
 *   step 1 (email)    : input-email  -> btn-continue-email
 *   step 2 (password) : input-password -> btn-login ("Sign in")
 */

export const PATHS = {
  /** Site root - what a user opens after reopening the browser. */
  home: '/',
  /** Login page (hash routing). */
  login: process.env.LOGIN_PATH ?? '/#login',
  /** Admin console - only admins may open it. */
  adminDashboard: process.env.ADMIN_DASHBOARD_PATH ?? '/#admin',
};

export const TIMEOUTS = {
  /** Render free tier may need to wake up before the login page shows. */
  appWake: 90_000,
  /** Time allowed between clicking Sign in and seeing the dashboard or an error. */
  loginOutcome: 60_000,
  /** The site locks sign-in for 30s after 3 wrong passwords; wait a bit longer. */
  lockoutCooldown: Number(process.env.LOCKOUT_COOLDOWN_MS ?? 31_000),
  /** "Too many requests. Wait a moment and try again." - first wait; grows on each retry (60s, 120s, 180s). */
  rateLimitWait: Number(process.env.RATE_LIMIT_WAIT_MS ?? 60_000),
};

/** Number of wrong passwords that triggers the lockout. */
export const LOCKOUT_THRESHOLD = Number(process.env.LOCKOUT_THRESHOLD ?? 3);

/** data-testid values used by the app. */
export const TEST_IDS = {
  loginPage: 'page-login',

  // Step 1 - email
  emailInput: 'input-email',
  continueWithEmail: 'btn-continue-email',
  emailError: 'error-email',
  googleSso: 'btn-google',
  createAccount: 'link-create-account',
  demoAccounts: 'btn-demo-accounts',

  // Step 2 - password
  passwordInput: 'input-password',
  signIn: 'btn-login',
  changeEmail: 'btn-change-email',
  showPassword: 'btn-toggle-password',
  rememberMe: 'checkbox-remember',
  forgotPassword: 'link-forgot-password',
  passwordError: 'error-password',
  loginErrorBanner: 'login-error-banner',
  /** "Too many failed attempts. Try again in N seconds." - shown instead of the error banner while locked. */
  loginLockout: 'login-lockout',

  // After login
  toastContainer: 'toast-container',
  adminLogout: 'admin-logout',
  userMenu: 'btn-user-menu',
  userMenuLogout: 'menu-logout',
};

export const SELECTORS = {
  /** Every place the login page shows an error. */
  loginErrors: [
    `[data-testid="${TEST_IDS.emailError}"]`,
    `[data-testid="${TEST_IDS.passwordError}"]`,
    `[data-testid="${TEST_IDS.loginErrorBanner}"]`,
    `[data-testid="${TEST_IDS.loginLockout}"]`,
  ].join(', '),
  /** Admin console links: Users, Agents, ERP Data, Audit log, Settings. */
  adminOnlyLinks: 'a[href^="#admin-"]',
  /** Role selector - not present in the app today; TC_ROLE_04/05 skip while it is missing. */
  roleSelector: 'select[name*="role" i], [data-testid*="role-select" i]',
};

export const TEXT = {
  appName: /ERP Consultant Copilot/i,
  loadingDatabase: /loading the company database/i,
  signedInToast: /signed in as/i,

  invalidCredentials: /incorrect|invalid|wrong/i,
  unknownAccount: /couldn.t find an account/i,
  /** Real lockout / rate limit. Use isLockoutMessage(): the warning "N attempts left before a
   *  30-second lockout" also contains "lockout" but is NOT a lockout. */
  lockoutOrRateLimit: /locked|lockout|too many|try again|captcha|temporarily|wait \d+/i,
  lockoutWarning: /attempts? left/i,
  rateLimited: /too many requests/i,
  required: /is required/i,
  invalidEmail: /valid email/i,
  inactiveAccount: /inactive|disabled|deactivated|suspended|contact (your |the )?admin/i,
  sessionExpired: /session (has )?expired|expired|sign\s?in again|log\s?in again/i,
  accessDenied: /don.t have access|can.t open it|access denied|not authori[sz]ed|forbidden/i,
  pageBroken: /something went wrong|unexpected error|page not found|don.t have access/i,

  /** Role badge text in the admin sidebar. */
  adminRoleBadge: 'Admin',

  /** Text that should never reach the user in an error message. */
  technicalError:
    /exception|stack ?trace|\bat \S+ \(|TypeError|ReferenceError|SyntaxError|undefined|\bnull\b|internal server error|\b5\d\d\b|ECONN|mongo|\bSQL\b/i,
};

/** True when the message says sign-in is locked / rate-limited (not just a warning). */
export function isLockoutMessage(message: string): boolean {
  return TEXT.lockoutOrRateLimit.test(message) && !TEXT.lockoutWarning.test(message);
}
