import { test, expect, newCleanPage, observe, openAppAs } from '../support/fixtures';
import { LoginPage } from '../../login/support/login.page';
import { apiLogin, isTokenValid } from '../../dashboard/support/admin-api';
import { findUser } from '../support/users-api';
import { USERS_IDS, USERS_PATHS, USERS_TEXT, USERS_TIMEOUTS } from '../support/users-config';

test.describe('Users - Suspend / Activate', () => {
  test.beforeEach(async ({ usersPage }) => {
    await usersPage.openAsAdmin();
  });

  test('TC-USR-110 - Suspend an active user', async ({ usersPage, temp }) => {
    const user = await temp.create({ tag: 'suspend' });
    await usersPage.reload();

    const res = await usersPage.toggleStatus(user.email);
    if (await usersPage.confirmModal.isVisible()) await usersPage.confirmButton.click(); // 2. Confirm if prompted

    expect(res?.status(), 'suspend saved').toBeLessThan(300);
    const row = usersPage.row(user.email);
    await expect(row.getByTestId(USERS_IDS.rowStatus), 'status becomes Suspended').toHaveText('Suspended', { timeout: USERS_TIMEOUTS.ui });
    await expect(row.getByTestId(USERS_IDS.toggleStatus), 'action changes to Activate').toHaveText('Activate');
    await usersPage.reload();
    await expect(usersPage.row(user.email).getByTestId(USERS_IDS.rowStatus), 'persists after refresh').toHaveText('Suspended');
  });

  test('TC-USR-111 - Suspended user cannot log in (Email)', async ({ browser, temp }) => {
    // A throwaway suspended user stands in for Sam Suspended (whose password the tests do not have).
    const user = await temp.create({ tag: 'suspended-login', status: 'suspended' });
    const page = await newCleanPage(browser);
    try {
      const login = new LoginPage(page);
      await login.goto();

      const result = await login.loginExpectingFailure(user.email, user.password);

      expect(result.outcome, 'login blocked').toBe('error');
      expect(result.message, "clear 'account suspended' message").toMatch(USERS_TEXT.accountSuspended);
      expect(result.message, "not 'wrong password'").not.toMatch(USERS_TEXT.wrongPassword);
    } finally {
      await page.context().close();
    }
  });

  test('TC-USR-112 - Suspended SSO user cannot log in', async () => {
    test.skip(
      true,
      'Google / Apple sign-in needs a real provider account and its consent screen, which cannot be automated. Run this case manually.',
    );
  });

  test('TC-USR-113 - Suspend user who is currently logged in', async ({ browser, usersPage, temp }) => {
    const user = await temp.create({ tag: 'suspend-live' });
    // 1. Test user logged in in another browser
    const { page: userPage, session } = await openAppAs(browser, user);
    try {
      await usersPage.reload();
      // 2. Admin suspends that user
      expect((await usersPage.toggleStatus(user.email))?.status(), 'suspend saved').toBeLessThan(300);

      // 3. User refreshes / sends a chat
      await userPage.reload();
      await expect(
        userPage.getByTestId('input-email').or(userPage.getByText(USERS_TEXT.accountSuspended)).first(),
        "user's session is ended: logged out / blocked",
      ).toBeVisible({ timeout: USERS_TIMEOUTS.ready });
      expect(await isTokenValid(session.token), 'old session token no longer accepted').toBe(false);
    } finally {
      await userPage.context().close();
    }
  });

  test('TC-USR-114 - Activate a suspended user', async ({ usersPage, temp }) => {
    // A throwaway suspended user stands in for Demo Consultant, so the seed data never changes.
    const user = await temp.create({ tag: 'activate', status: 'suspended' });
    await usersPage.reload();
    await expect(usersPage.rowAction(user.email, 'toggleStatus')).toHaveText('Activate');

    expect((await usersPage.toggleStatus(user.email))?.status(), 'activate saved').toBeLessThan(300);

    const row = usersPage.row(user.email);
    await expect(row.getByTestId(USERS_IDS.rowStatus), 'status Active').toHaveText('Active', { timeout: USERS_TIMEOUTS.ui });
    await expect(row.getByTestId(USERS_IDS.toggleStatus), 'action changes to Suspend').toHaveText('Suspend');
    expect((await apiLogin(user)).status(), 'login works').toBe(200);
  });

  test('TC-USR-115 - Data retained through suspend/activate', async ({ usersPage, temp }) => {
    const user = await temp.create({ tag: 'retain', role: 'admin', name: 'PW Auto Retain' });
    await usersPage.reload();
    const before = (await usersPage.readRows()).find((r) => r.email.toLowerCase() === user.email)!;

    expect((await usersPage.toggleStatus(user.email))?.status()).toBeLessThan(300);
    await expect(usersPage.rowAction(user.email, 'toggleStatus')).toHaveText('Activate', { timeout: USERS_TIMEOUTS.ui });
    expect((await usersPage.toggleStatus(user.email))?.status()).toBeLessThan(300);
    await expect(usersPage.rowAction(user.email, 'toggleStatus')).toHaveText('Suspend', { timeout: USERS_TIMEOUTS.ui });

    await usersPage.reload();
    const after = (await usersPage.readRows()).find((r) => r.email.toLowerCase() === user.email)!;
    expect(
      { name: after.name, role: after.role, provider: after.provider, chats: after.chats, status: after.status },
      'name, role, chats unchanged',
    ).toEqual({ name: before.name, role: before.role, provider: before.provider, chats: before.chats, status: 'Active' });
    expect((await apiLogin(user)).status(), 'history intact: user can sign in again').toBe(200);
  });

  test('TC-USR-116 - Suspended admin loses admin access', async ({ browser, temp }) => {
    // A throwaway suspended admin stands in for Aisha Admin (whose password the tests do not have).
    const admin = await temp.create({ tag: 'suspended-admin', role: 'admin', status: 'suspended' });
    const res = await apiLogin(admin);
    expect(res.status(), 'login blocked').not.toBe(200);

    const page = await newCleanPage(browser);
    try {
      const login = new LoginPage(page);
      await login.goto();
      const result = await login.loginExpectingFailure(admin.email, admin.password);
      expect(result.outcome, 'login blocked').toBe('error');
      expect(result.message).toMatch(USERS_TEXT.accountSuspended);
      await page.goto(USERS_PATHS.users);
      await expect(page.getByTestId(USERS_IDS.table), 'admin console not accessible').toHaveCount(0);
    } finally {
      await page.context().close();
    }
  });

  test('TC-USR-117 - Rapid Suspend/Activate toggling', async ({ page, usersPage, temp }) => {
    const user = await temp.create({ tag: 'rapid' });
    await usersPage.reload();
    const writes = usersPage.countUserWrites();
    const button = usersPage.rowAction(user.email, 'toggleStatus');

    for (let i = 0; i < 5; i++) await button.click({ timeout: 5_000 }).catch(() => {});
    await page.waitForLoadState('networkidle').catch(() => {});
    await page.waitForTimeout(3_000);

    const uiStatus = await usersPage.row(user.email).getByTestId(USERS_IDS.rowStatus).innerText();
    const dbStatus = (await findUser(user.email))?.status;
    observe(`${writes.requests.length} status requests sent for 5 clicks; final status ${dbStatus}.`);
    expect(uiStatus.toLowerCase(), 'UI and DB consistent').toBe(dbStatus);
    await usersPage.reload();
    await expect(usersPage.row(user.email).getByTestId(USERS_IDS.rowStatus), 'same after refresh').toHaveText(uiStatus);
  });

  test('TC-USR-118 - Suspend confirmation', async ({ usersPage, temp }) => {
    const user = await temp.create({ tag: 'suspend-confirm', name: 'PW Auto Confirm Me' });
    await usersPage.reload();

    const res = await usersPage.withUserWrite(() => usersPage.rowAction(user.email, 'toggleStatus').click(), 5_000);

    if (await usersPage.confirmModal.isVisible()) {
      await expect(usersPage.confirmMessage, 'confirmation names the user').toContainText(user.name);
      await usersPage.confirmCancel.click();
      await expect(usersPage.confirmModal).toBeHidden();
      expect((await findUser(user.email))?.status, 'Cancel leaves status unchanged').toBe('active');
    } else {
      expect(res, 'without a confirmation the click saves at once').not.toBeNull();
      observe('Suspend takes effect at once: no confirmation dialog is designed for it.');
      await expect(usersPage.toast(USERS_TEXT.suspendedToast), 'user is told about the change').toBeVisible();
    }
  });
});
