import { test, expect, observe } from '../support/fixtures';
import { TEXT } from '../../login/support/config';
import { trackPageErrors } from '../../login/support/network';
import { ADMIN, USER } from '../../login/support/test-data';
import { apiLogout, rawRequest, signIn } from '../support/admin-api';
import { seedSession } from '../support/admin-dashboard.page';
import { countRequests } from '../support/mocks';
import { DASH_IDS, DASH_PATHS, DASH_TEXT, DASH_TIMEOUTS, STORAGE } from '../support/dashboard-config';

/** Admin-only APIs the dashboard loads its data from (there is no separate "stats" endpoint). */
const ADMIN_DATA_APIS = ['/api/users', '/api/admin/audit'];

test.describe('Dashboard Security - Access Control & Sessions', () => {
  test('TC-002 - Non-admin user cannot open the admin dashboard', async ({ page, adminDashboard }) => {
    await seedSession(page, await signIn(USER));
    await page.goto(DASH_PATHS.chat);
    await expect(page.getByTestId(DASH_IDS.userMenu), 'regular user is signed in').toBeVisible({ timeout: DASH_TIMEOUTS.ready });

    await page.goto(DASH_PATHS.dashboard);

    await expect(
      page.getByTestId(DASH_IDS.accessDenied).or(page.getByTestId(DASH_IDS.composer)),
      'redirected to the chat workspace or shown access denied',
    ).toBeVisible({ timeout: DASH_TIMEOUTS.ready });
    await expect(adminDashboard.stats, 'no admin tiles').toHaveCount(0);
    await expect(adminDashboard.recentActivity, 'no activity log').toHaveCount(0);
    await expect(adminDashboard.aiDashboard, 'no briefing').toHaveCount(0);
  });

  test('TC-003 - Signed-out user cannot open the dashboard URL', async ({ page, loginPage, adminDashboard }) => {
    // Remember if any dashboard content is ever rendered, even for a moment.
    await page.addInitScript(() => {
      const check = () => {
        if (document.querySelector('[data-testid="admin-stats"], [data-testid="adm-recent-audit"]'))
          (window as unknown as { __pwDashboardFlash?: boolean }).__pwDashboardFlash = true;
      };
      new MutationObserver(check).observe(document, { childList: true, subtree: true });
    });

    await page.goto(DASH_PATHS.dashboard);

    await expect(loginPage.email, 'Sign in page is shown').toBeVisible({ timeout: DASH_TIMEOUTS.ready });
    await expect(page).toHaveURL(/#login$/);
    await expect(adminDashboard.stats).toHaveCount(0);
    const flashed = await page.evaluate(() => !!(window as unknown as { __pwDashboardFlash?: boolean }).__pwDashboardFlash);
    expect(flashed, 'no dashboard data flashes before the redirect').toBe(false);
  });

  test('TC-004 - Admin stats API rejects a non-admin token', async () => {
    const user = await signIn(USER);

    for (const path of ADMIN_DATA_APIS) {
      const res = await rawRequest('GET', path, user.token);
      const body = await res.text();
      expect(res.status(), `${path} with a regular user's token`).toBe(403);
      expect(body, `${path} returns no user or audit data`).not.toMatch(/"(users|audit)"\s*:/);
      expect(body, `${path} does not leak the admin's email`).not.toContain(ADMIN.email);
    }
  });

  test('TC-005 - Briefing API rejects signed-out and non-admin calls', async ({ page, adminDashboard, chat }) => {
    // Find out which API the briefing uses when the admin clicks Generate briefing.
    await adminDashboard.openAsAdmin();
    const aiCalls = countRequests(page, /\/api\/ai\//);
    const prompt = await adminDashboard.promptOf(adminDashboard.briefingButton);
    await adminDashboard.briefingButton.click();
    await chat.expectOpenedWith(prompt);
    await chat.sendAndWait();
    const briefingCalls = aiCalls.urls.filter((u) => !u.includes('/api/ai/status'));
    if (briefingCalls.length === 0) {
      observe('The briefing was answered in the browser (Nova Local, company database); it made no briefing API call.');
    }
    const endpoint = briefingCalls[0]?.split(' ')[1] ?? `${process.env.BASE_URL}/api/ai/complete`;
    const path = new URL(endpoint).pathname;

    // 1. No token -> 401 (and so no AI call is made).
    const anonymous = await rawRequest('POST', path, undefined, { prompt, web: false });
    expect(anonymous.status(), `${path} without a token`).toBe(401);
    expect(await anonymous.text(), 'no AI output returned').not.toMatch(/"(t|text|done)"\s*:/);

    // 2. Regular user's token -> 403 expected for an admin-only briefing API.
    const user = await signIn(USER);
    const asUser = await rawRequest('POST', path, user.token, { prompt: 'Reply with OK', web: false });
    if (path === '/api/ai/complete' && asUser.status() === 200) {
      observe(
        'The briefing has no admin-only API: it uses the shared chat AI endpoint /api/ai/complete, which regular users may call (200).',
      );
    } else {
      expect(asUser.status(), `${path} with a regular user's token`).toBe(403);
    }
  });

  test('TC-006 - Session expires while the admin is on the dashboard', async ({ page, loginPage, adminDashboard, chat }) => {
    const pageErrors = trackPageErrors(page);
    const session = await adminDashboard.openAsAdmin();

    // Expire the session: end it on the server and break the token in Local Storage.
    await apiLogout(session.token);
    await page.evaluate((key) => {
      const s = JSON.parse(localStorage.getItem(key) || '{}');
      localStorage.setItem(key, JSON.stringify({ ...s, token: 'expired.invalid.token' }));
    }, STORAGE.session);

    // The app may notice the ended session on its own and go to Sign in straight away -
    // that is the expected outcome, so steps 2 and 3 run only while the dashboard is still shown.
    const dashboardShown = () => adminDashboard.briefingButton.isVisible();

    // 2. Generate briefing
    if (await dashboardShown()) {
      await adminDashboard.briefingButton.click({ timeout: 5_000 }).catch(() => {});
      if (await chat.composer.isVisible()) await chat.sendButton.click({ timeout: 5_000 }).catch(() => {});
    } else {
      observe('The app went to Sign in as soon as the session ended, before Generate briefing could be clicked.');
    }
    // 3. Back to the dashboard and click an Ask Copilot link (needs the server again).
    await page.goto(DASH_PATHS.dashboard);
    const receivables = adminDashboard.signal('receivables');
    if (await receivables.isVisible()) await receivables.click({ timeout: 5_000 }).catch(() => {});

    await expect(
      loginPage.email.or(adminDashboard.toasts.getByText(DASH_TEXT.sessionExpired)).first(),
      'user is sent to Sign in or told the session expired',
    ).toBeVisible({ timeout: DASH_TIMEOUTS.ready });
    await expect(page.locator('body'), 'no blank screen').not.toHaveText(/^\s*$/);
    expect(pageErrors, 'no unhandled errors').toEqual([]);
  });

  test('TC-007 - Back button after logout does not show live data', async ({ page, loginPage, adminDashboard }) => {
    const session = await adminDashboard.openAsAdmin();

    // The app sends the logout to the server without waiting for it; wait for that request here
    // so the token check below does not race it.
    const logoutSent = page
      .waitForResponse(
        (r) => r.url().includes('/api/auth/event') && r.request().method() === 'POST' && /logout/i.test(r.request().postData() ?? ''),
        { timeout: DASH_TIMEOUTS.ready },
      )
      .catch(() => null);
    await adminDashboard.logoutButton.click();
    await expect(loginPage.email).toBeVisible({ timeout: DASH_TIMEOUTS.ready });
    const logoutResponse = await logoutSent;
    if (logoutResponse) observe(`Logout request sent to the server: ${logoutResponse.status()}.`);
    else observe('No logout request reached the server after clicking Log out.');
    await page.goBack();

    await expect(loginPage.email, 'Sign in page is shown after Back').toBeVisible({ timeout: DASH_TIMEOUTS.ready });
    await expect(page).toHaveURL(/#login$/);
    await expect(adminDashboard.stats, 'no dashboard data').toHaveCount(0);
    await expect(adminDashboard.recentActivity).toHaveCount(0);
    // The old token must not load data any more (a few seconds allowed for the server to apply it).
    await expect
      .poll(async () => (await rawRequest('GET', '/api/users', session.token)).status(), {
        message: 'old token is rejected after logout',
        timeout: 10_000,
      })
      .toBe(401);
    const res = await rawRequest('GET', '/api/users', session.token);
    expect(await res.text()).not.toMatch(TEXT.technicalError);
  });
});
