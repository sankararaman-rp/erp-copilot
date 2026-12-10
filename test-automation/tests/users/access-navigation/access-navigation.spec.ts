import { test, expect } from '../support/fixtures';
import { ADMIN, USER } from '../../login/support/test-data';
import { apiLogout, rawRequest, signIn } from '../../dashboard/support/admin-api';
import { seedSession } from '../../dashboard/support/admin-dashboard.page';
import { findUser } from '../support/users-api';
import { SEED, USERS_IDS, USERS_PATHS, USERS_TEXT, USERS_TIMEOUTS } from '../support/users-config';

/** Initials the app shows in the avatar: first letter of the first two words. */
const initialsOf = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join('');

test.describe('Users - Access & Navigation', () => {
  test('TC-USR-001 - Admin opens Users page from sidebar', async ({ page, usersPage }) => {
    // 1. Log in as Admin (API sign-in, no login form) -> admin console
    await seedSession(page, await signIn(ADMIN));
    await page.goto(USERS_PATHS.dashboard);
    await expect(page.getByTestId(USERS_IDS.dashboardStats)).toBeVisible({ timeout: USERS_TIMEOUTS.ready });

    // 2. Click 'Users' in the left sidebar
    await usersPage.navUsers.click();

    await expect(page).toHaveURL(/#admin-users$/);
    await expect(page.getByText(USERS_TEXT.crumb, { exact: true }).first(), "'Admin console' label").toBeVisible();
    await expect(usersPage.title, "'Users' heading").toHaveText(USERS_TEXT.heading);
    await expect(usersPage.navUsers, 'Users menu item is highlighted').toHaveAttribute('aria-current', 'page');
    await usersPage.waitReady();
    await expect(usersPage.rows.first(), 'user table loads').toBeVisible();
  });

  test('TC-USR-002 - Direct URL access while logged in as Admin', async ({ page, usersPage }) => {
    await usersPage.openAsAdmin();

    await page.goto(new URL(USERS_PATHS.users, process.env.BASE_URL).toString());

    await usersPage.waitReady();
    await expect(page).toHaveURL(/#admin-users$/);
    await expect(usersPage.title).toHaveText(USERS_TEXT.heading);
    expect(await usersPage.countNumber(), 'full list is shown').toBe(await usersPage.rows.count());
    expect(await usersPage.rows.count(), 'list is not empty').toBeGreaterThan(0);
  });

  test('TC-USR-003 - Direct URL access when logged out', async ({ page, loginPage, usersPage }) => {
    const userData: string[] = [];
    page.on('response', async (r) => {
      if (new URL(r.url()).pathname === '/api/users' && r.status() < 300) userData.push(await r.text().catch(() => ''));
    });
    // Remember if the users table is ever rendered, even for a moment.
    await page.addInitScript((tableId) => {
      new MutationObserver(() => {
        if (document.querySelector(`[data-testid="${tableId}"]`))
          (window as unknown as { __pwUsersFlash?: boolean }).__pwUsersFlash = true;
      }).observe(document, { childList: true, subtree: true });
    }, USERS_IDS.table);

    await page.goto(USERS_PATHS.users);

    await expect(loginPage.email, 'redirected to login').toBeVisible({ timeout: USERS_TIMEOUTS.ready });
    await expect(page).toHaveURL(/#login$/);
    await expect(usersPage.table).toHaveCount(0);
    const flashed = await page.evaluate(() => !!(window as unknown as { __pwUsersFlash?: boolean }).__pwUsersFlash);
    expect(flashed, 'no user table rendered before the redirect').toBe(false);
    expect(userData, 'no user data in network responses').toEqual([]);
  });

  test('TC-USR-004 - Non-admin user cannot open Users page', async ({ page, usersPage }) => {
    const usersCalls: number[] = [];
    page.on('response', (r) => {
      if (new URL(r.url()).pathname === '/api/users' && r.request().method() === 'GET') usersCalls.push(r.status());
    });
    // 1. Log in as a User-role account
    await seedSession(page, await signIn(USER));
    await page.goto(USERS_PATHS.chat);
    await expect(page.getByTestId(USERS_IDS.userMenu), 'normal user is signed in').toBeVisible({ timeout: USERS_TIMEOUTS.ready });

    // 2. Open /#admin-users directly
    await page.goto(USERS_PATHS.users);

    await expect(
      page.getByTestId(USERS_IDS.accessDenied).or(page.getByTestId(USERS_IDS.composer)).first(),
      'access denied or redirected to the chat workspace',
    ).toBeVisible({ timeout: USERS_TIMEOUTS.ready });
    await expect(usersPage.table, 'no user list').toHaveCount(0);
    // 3. Check sidebar
    await expect(usersPage.nav, 'no Admin console sidebar').toHaveCount(0);
    await expect(usersPage.navUsers, 'no Users menu').toHaveCount(0);
    expect(
      usersCalls.every((s) => s === 403),
      `users API not called or answered 403 (got ${usersCalls.join(', ') || 'no call'})`,
    ).toBe(true);
  });

  test('TC-USR-005 - Page refresh keeps admin on Users page', async ({ page, usersPage }) => {
    await usersPage.openAsAdmin();
    const before = (await usersPage.visibleEmails()).sort();

    await page.reload(); // F5

    await usersPage.waitReady();
    await expect(page).toHaveURL(/#admin-users$/);
    await expect(usersPage.title, 'still on Users page').toHaveText(USERS_TEXT.heading);
    await expect(usersPage.nav.getByText(ADMIN.email), 'session preserved').toBeVisible();
    expect((await usersPage.visibleEmails()).sort(), 'list reloads correctly').toEqual(before);
  });

  test('TC-USR-006 - Browser Back/Forward navigation', async ({ page, usersPage }) => {
    await usersPage.openAsAdmin();
    const nav = (name: 'dashboard' | 'users' | 'agents') =>
      page.getByTestId({ dashboard: USERS_IDS.navDashboard, users: USERS_IDS.navUsers, agents: USERS_IDS.navAgents }[name]);
    const expectOn = async (name: 'dashboard' | 'users' | 'agents', hash: RegExp, ready: string) => {
      await expect(page).toHaveURL(hash);
      await expect(page.getByTestId(ready).first(), `${name} page content is shown (no blank screen)`).toBeVisible({
        timeout: USERS_TIMEOUTS.ready,
      });
      await expect(nav(name), `${name} menu is highlighted`).toHaveAttribute('aria-current', 'page');
    };

    // 1. Dashboard > Users > Agents
    await nav('dashboard').click();
    await expectOn('dashboard', /#admin$/, USERS_IDS.dashboardStats);
    await nav('users').click();
    await expectOn('users', /#admin-users$/, USERS_IDS.table);
    await nav('agents').click();
    await expectOn('agents', /#admin-agents$/, USERS_IDS.agentTable);

    // 2. Back twice, then Forward
    await page.goBack();
    await expectOn('users', /#admin-users$/, USERS_IDS.table);
    await page.goBack();
    await expectOn('dashboard', /#admin$/, USERS_IDS.dashboardStats);
    await page.goForward();
    await expectOn('users', /#admin-users$/, USERS_IDS.table);
  });

  test('TC-USR-007 - Expired session while on Users page', async ({ page, loginPage, usersPage, temp }) => {
    const target = await temp.create({ tag: 'expired-session' });
    const session = await usersPage.openAsAdmin();
    await expect(usersPage.row(target.email)).toBeVisible();

    // 2. Expire the session: end it on the server (the app keeps its token in memory).
    await apiLogout(session.token);

    // 3. Click Suspend on a user
    await usersPage.rowAction(target.email, 'toggleStatus').click();

    await expect(
      loginPage.email.or(usersPage.toast(USERS_TEXT.sessionExpired)).first(),
      'redirected to login / told the session expired',
    ).toBeVisible({ timeout: USERS_TIMEOUTS.ready });
    await expect(usersPage.toast(USERS_TEXT.sessionExpired), 'session-expired message').toBeVisible();
    await expect(loginPage.email, 'login page is shown').toBeVisible({ timeout: USERS_TIMEOUTS.ui });
    expect((await findUser(target.email))?.status, 'action not performed').toBe('active');
  });

  test('TC-USR-008 - Logout from Users page', async ({ page, loginPage, usersPage }) => {
    const session = await usersPage.openAsAdmin();
    const logoutSent = page
      .waitForResponse((r) => r.url().includes('/api/auth/event') && r.request().method() === 'POST', {
        timeout: USERS_TIMEOUTS.ready,
      })
      .catch(() => null);

    // 1. Click 'Log out' in sidebar
    await page.getByTestId(USERS_IDS.logout).click();
    await expect(loginPage.email, 'redirected to login').toBeVisible({ timeout: USERS_TIMEOUTS.ready });
    await logoutSent;

    // 2. Press browser Back
    await page.goBack();

    await expect(loginPage.email, 'still on login after Back').toBeVisible({ timeout: USERS_TIMEOUTS.ready });
    await expect(usersPage.table, 'cached user list not shown').toHaveCount(0);
    await expect(page.getByText(SEED.priyaSharma), 'no user data visible').toHaveCount(0);
    await expect
      .poll(async () => (await rawRequest('GET', '/api/users', session.token)).status(), {
        message: 'admin APIs return 401 for the old token',
        timeout: 10_000,
      })
      .toBe(401);
  });

  test('TC-USR-009 - Sidebar footer shows logged-in admin', async ({ usersPage }) => {
    const session = await usersPage.openAsAdmin();
    const name = session.user.name;

    const footer = usersPage.nav.locator('.adm-me');
    await expect(usersPage.nav.getByTestId(USERS_IDS.adminName), 'admin name').toHaveText(name);
    expect(name, `display name is '${SEED.erpAdmin}'`).toBe(SEED.erpAdmin);
    await expect(footer, 'admin email').toContainText(ADMIN.email);
    await expect(usersPage.nav.getByTestId(USERS_IDS.roleBadge), "'Admin' badge").toHaveText('Admin');
    await expect(footer.locator('.uavatar'), 'avatar initials').toHaveText(initialsOf(name));
    expect(initialsOf(SEED.erpAdmin), "initials of 'ERP Admin'").toBe('EA');
  });

  test("TC-USR-010 - 'Open chat workspace' link from admin console", async ({ page, usersPage }) => {
    await usersPage.openAsAdmin();

    await page.getByTestId(USERS_IDS.openChat).click();

    await expect(page).toHaveURL(/#new$/);
    await expect(page.getByTestId(USERS_IDS.composer), 'chat workspace opens').toBeVisible({ timeout: USERS_TIMEOUTS.ready });

    // Can navigate back to the admin console
    await page.goBack();
    await expect(page).toHaveURL(/#admin-users$/);
    await usersPage.waitReady();
    await expect(usersPage.title).toHaveText(USERS_TEXT.heading);
  });
});
