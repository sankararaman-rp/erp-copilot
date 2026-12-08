import { test, expect, newCleanPage, observe } from '../support/fixtures';
import { TEXT } from '../../login/support/config';
import { LoginPage } from '../../login/support/login.page';
import { USER, WRONG_PASSWORD } from '../../login/support/test-data';
import { auditAddedSince, auditMark, createTestUser, deleteTestUser, rawRequest, suspendUser } from '../support/admin-api';
import type { ActivityEntry } from '../support/admin-dashboard.page';
import { DASH_IDS, DASH_PATHS, DASH_TEXT, STORAGE } from '../support/dashboard-config';

/**
 * Sign-in security as seen in the admin dashboard's Recent activity: blocked accounts,
 * wrong passwords, unknown emails and repeated attempts.
 */

const lower = (email: string) => email.toLowerCase();
const norm = (entry: ActivityEntry | undefined) => entry && { ...entry, actor: lower(entry.actor) };

test.describe('Dashboard Security - Sign-in Events', () => {
  test("TC-023 - Suspended user's sign-in is blocked and logged as login_blocked", async ({ browser, adminDashboard }) => {
    const user = await createTestUser('blocked');
    try {
      await suspendUser(user.id);
      await adminDashboard.openAsAdmin();

      const other = await newCleanPage(browser);
      const loginPage = new LoginPage(other);
      await loginPage.goto();
      const result = await loginPage.attemptLogin(user.email, user.password);
      expect(result.outcome, 'sign-in is refused').toBe('error');
      expect(result.message, 'suspended / blocked message').toMatch(DASH_TEXT.suspended);
      const stored = await other.evaluate((key) => localStorage.getItem(key), STORAGE.session);
      expect(stored ? JSON.parse(stored).token : null, 'no session is created').toBeFalsy();
      await other.context().close();

      await adminDashboard.reload();
      const [top] = await adminDashboard.recentEntries();
      expect(norm(top), 'top entry').toEqual({
        action: 'login_blocked',
        detail: `${user.email} via Email`,
        actor: lower(user.email),
        ago: 'Just now',
      });
    } finally {
      await deleteTestUser(user);
    }
  });

  test('TC-024 - Wrong password is not logged as a successful login', async ({ browser, adminDashboard }) => {
    await adminDashboard.openAsAdmin();
    const mark = await auditMark();

    const other = await newCleanPage(browser);
    const loginPage = new LoginPage(other);
    await loginPage.goto();
    const result = await loginPage.loginExpectingFailure(USER.email, WRONG_PASSWORD);
    await other.context().close();

    expect(result.outcome, 'sign-in fails').toBe('error');
    expect(result.message, 'generic error').toMatch(TEXT.invalidCredentials);
    expect(result.message).not.toMatch(TEXT.technicalError);

    await adminDashboard.reload();
    const added = await auditAddedSince(mark, USER.email);
    expect(added.filter((a) => a.action === 'login'), 'no login entry for the failed attempt').toEqual([]);
    const [top] = await adminDashboard.recentEntries();
    expect(norm(top)?.action === 'login' && norm(top)?.actor === lower(USER.email), 'top entry is not a login by that user').toBe(false);
    if (added.some((a) => a.action === 'login_failed')) {
      observe('A "login_failed" entry is logged for a wrong password (keep if the spec requires it).');
    }
  });

  test(
    'TC-025 - Sign-in with an unregistered email',
    {
      annotation: {
        type: 'retest',
        description: 'BUG-01 (bug-reports/login-admin-bug-report.md) - fixed in the app; this test confirms the fix',
      },
    },
    async ({ browser, adminDashboard }) => {
      const UNKNOWN = 'nouser@test.com';
      await adminDashboard.openAsAdmin();
      const mark = await auditMark();

      const other = await newCleanPage(browser);
      const loginPage = new LoginPage(other);
      await loginPage.goto();
      const result = await loginPage.loginExpectingFailure(UNKNOWN, WRONG_PASSWORD);
      await other.context().close();

      expect(result.outcome, 'sign-in fails').toBe('error');
      expect(result.message).not.toMatch(TEXT.technicalError);
      const added = await auditAddedSince(mark, UNKNOWN);
      expect(added.filter((a) => a.action === 'login'), 'no login entry').toEqual([]);

      // Must not reveal that the account does not exist: the page goes on to the password step
      // and then shows the same generic error as a wrong password.
      expect(result.stage, 'unknown email is not rejected at the email step').toBe('password');
      expect(result.message, 'error does not reveal whether the account exists').not.toMatch(DASH_TEXT.accountEnumeration);
      expect(result.message, 'generic invalid-credentials error').toMatch(TEXT.invalidCredentials);
    },
  );

  test('TC-026 - Blocked user gets no usable session', async ({ browser, adminDashboard }) => {
    const user = await createTestUser('no-session');
    try {
      await suspendUser(user.id);
      await adminDashboard.openAsAdmin();
      const mark = await auditMark();

      const other = await newCleanPage(browser);
      const loginPage = new LoginPage(other);
      await loginPage.goto();
      const result = await loginPage.attemptLogin(user.email, user.password);
      expect(result.outcome, 'sign-in is blocked').toBe('error');

      await other.goto(DASH_PATHS.chat);
      // The Sign in page stays on its password step after the refusal, so check the page, not the email box.
      await expect(loginPage.root, 'user stays on Sign in').toBeVisible({ timeout: 60_000 });
      await expect(other.getByTestId(DASH_IDS.composer), 'chat workspace is not opened').toHaveCount(0);
      await other.context().close();

      for (const path of ['/api/auth/me', '/api/users', '/api/data/snapshot']) {
        expect((await rawRequest('GET', path)).status(), `${path} without a valid token`).toBe(401);
      }
      const added = await auditAddedSince(mark, user.email);
      expect(added.map((a) => a.action), 'blocked attempt is logged').toContain('login_blocked');
      expect(added.filter((a) => a.action === 'logout'), 'no logout entry for the blocked attempt').toEqual([]);

      await adminDashboard.reload();
      const entries = (await adminDashboard.recentEntries()).map(norm);
      expect(entries.filter((e) => e?.actor === lower(user.email) && e?.action === 'logout')).toEqual([]);
    } finally {
      await deleteTestUser(user);
    }
  });

  test('TC-038 - Repeated blocked sign-in attempts', async ({ adminDashboard }) => {
    const user = await createTestUser('repeat-blocked');
    try {
      await suspendUser(user.id);
      await adminDashboard.openAsAdmin();
      const mark = await auditMark();

      const statuses: number[] = [];
      for (let i = 0; i < 10; i++) {
        const res = await rawRequest('POST', '/api/auth/login', undefined, { email: user.email, password: user.password });
        statuses.push(res.status());
      }

      expect(statuses.filter((s) => s >= 500), `no server errors (${statuses.join(', ')})`).toEqual([]);
      expect(statuses.every((s) => s === 403 || s === 429), `each attempt is refused (${statuses.join(', ')})`).toBe(true);
      const refused = statuses.filter((s) => s === 403).length;
      const logged = (await auditAddedSince(mark, user.email)).filter((a) => a.action === 'login_blocked').length;
      expect(logged, 'each refused attempt is logged').toBe(refused);
      if (statuses.includes(429)) observe(`Rate limited after ${statuses.indexOf(429)} attempts (statuses: ${statuses.join(', ')}).`);

      const started = Date.now();
      await adminDashboard.reload();
      expect(Date.now() - started, 'dashboard stays responsive').toBeLessThan(30_000);
      expect(norm((await adminDashboard.recentEntries())[0])).toMatchObject({ action: 'login_blocked', actor: lower(user.email) });
    } finally {
      await deleteTestUser(user);
    }
  });
});
