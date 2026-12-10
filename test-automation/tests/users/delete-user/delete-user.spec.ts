import { test, expect, observe, openAppAs } from '../support/fixtures';
import { trackPageErrors } from '../../login/support/network';
import { apiLogin, isTokenValid } from '../../dashboard/support/admin-api';
import { countLabel, deleteUserByEmail, usersWithEmail } from '../support/users-api';
import { USERS_IDS, USERS_PATHS, USERS_TEXT, USERS_TIMEOUTS } from '../support/users-config';

test.describe('Users - Delete User', () => {
  test.beforeEach(async ({ usersPage }) => {
    await usersPage.openAsAdmin();
  });

  test('TC-USR-128 - Delete confirmation dialog', async ({ usersPage, temp }) => {
    const user = await temp.create({ tag: 'delete-dialog', name: 'PW Auto Delete Dialog' });
    await usersPage.reload();

    await usersPage.rowAction(user.email, 'delete').click();

    await expect(usersPage.confirmModal, 'confirmation dialog').toBeVisible();
    await expect(usersPage.confirmMessage, 'names the user').toContainText(user.name);
    await expect(usersPage.confirmMessage, 'shows the email').toContainText(user.email);
    expect
      .soft(await usersPage.confirmMessage.innerText(), "warns it's permanent")
      .toMatch(/permanent|cannot be undone|can.t be undone|will be deleted/i);
    await expect(usersPage.confirmCancel, 'Cancel button').toHaveText('Cancel');
    await expect(usersPage.confirmButton, 'Delete button').toHaveText(/Delete/);
    await usersPage.confirmCancel.click();
  });

  test('TC-USR-129 - Cancel delete', async ({ usersPage, temp }) => {
    const user = await temp.create({ tag: 'delete-cancel' });
    await usersPage.reload();
    const before = await usersPage.countText();
    const writes = usersPage.countUserWrites();

    await usersPage.rowAction(user.email, 'delete').click();
    await usersPage.confirmCancel.click();

    await expect(usersPage.confirmModal).toBeHidden();
    await expect(usersPage.row(user.email), 'user remains').toBeVisible();
    await expect(usersPage.count, 'count unchanged').toHaveText(before);
    expect(writes.requests, 'nothing sent').toEqual([]);
    expect(await usersWithEmail(user.email)).toHaveLength(1);
  });

  test('TC-USR-130 - Confirm delete', async ({ usersPage, temp }) => {
    const user = await temp.create({ tag: 'delete-confirm' });
    await usersPage.reload();
    const before = await usersPage.countNumber();

    const res = await usersPage.deleteUser(user.email);

    expect(res?.status(), 'deleted').toBeLessThan(300);
    await expect(usersPage.row(user.email), 'row removed').toHaveCount(0, { timeout: USERS_TIMEOUTS.ui });
    await expect(usersPage.count, 'count -1').toHaveText(countLabel(before - 1));
    await expect(usersPage.toast(USERS_TEXT.deleted), 'success message').toBeVisible();
    await usersPage.reload();
    await usersPage.searchFor(user.email);
    await expect(usersPage.rows, 'not found by search after refresh').toHaveCount(0);
  });

  test('TC-USR-131 - Deleted user cannot log in', async ({ usersPage, temp }) => {
    const user = await temp.create({ tag: 'delete-login' });
    await usersPage.reload();

    expect((await usersPage.deleteUser(user.email))?.status()).toBeLessThan(300);

    expect((await apiLogin(user)).status(), 'email login fails').not.toBe(200);
    observe('SSO (Google / Apple) sign-in of a deleted user needs a real provider account; check it manually.');
  });

  test("TC-USR-132 - Deleted user's active session ends", async ({ browser, usersPage, temp }) => {
    const user = await temp.create({ tag: 'delete-session' });
    // 1. User logged in elsewhere
    const { page: userPage, session } = await openAppAs(browser, user);
    try {
      await usersPage.reload();
      // 2. Admin deletes user
      expect((await usersPage.deleteUser(user.email))?.status()).toBeLessThan(300);

      // 3. User refreshes
      await userPage.reload();
      await expect(userPage.getByTestId('input-email'), 'user logged out').toBeVisible({ timeout: USERS_TIMEOUTS.ready });
      expect(await isTokenValid(session.token), 'session invalid').toBe(false);
    } finally {
      await userPage.context().close();
    }
  });

  test("TC-USR-133 - Deleted user's chats handled", async ({ browser, page, usersPage, temp }) => {
    test.setTimeout(240_000);
    const user = await temp.create({ tag: 'delete-chats' });
    const { page: userPage } = await openAppAs(browser, user);
    try {
      await userPage.getByTestId(USERS_IDS.composer).fill('Hello');
      await userPage.getByTestId(USERS_IDS.send).click();
      await expect(userPage.getByTestId(USERS_IDS.assistantMessage)).toHaveCount(1, { timeout: USERS_TIMEOUTS.ready });
    } finally {
      await userPage.context().close();
    }
    const pageErrors = trackPageErrors(page);
    await usersPage.reload();

    // 1. Delete a user with chats
    expect((await usersPage.deleteUser(user.email))?.status()).toBeLessThan(300);

    // 2. Dashboard, Agents, chat data: no errors or orphan references
    await page.goto(USERS_PATHS.dashboard);
    await expect(page.getByTestId(USERS_IDS.dashboardStats), 'Dashboard loads').toBeVisible({ timeout: USERS_TIMEOUTS.ready });
    await page.goto(USERS_PATHS.agents);
    await expect(page.getByTestId(USERS_IDS.agentTable), 'Agents loads').toBeVisible({ timeout: USERS_TIMEOUTS.ready });
    await expect(page.getByTestId(USERS_IDS.agentTable), 'no orphan owner references').not.toContainText(/undefined|null|unknown user/i);
    const orphanChats = await page.evaluate((id) => {
      const state = JSON.parse(localStorage.getItem('erp-copilot-v2') || '{}');
      return (state.chats ?? []).filter((c: { ownerId?: string }) => c.ownerId === id).length;
    }, user.id);
    expect(orphanChats, 'no chats left for the deleted user').toBe(0);
    expect(pageErrors, 'no errors').toEqual([]);
  });

  test('TC-USR-134 - Delete a suspended user', async ({ usersPage, temp }) => {
    const user = await temp.create({ tag: 'delete-suspended', status: 'suspended' });
    await usersPage.reload();

    expect((await usersPage.deleteUser(user.email))?.status(), 'deleted successfully').toBeLessThan(300);

    await expect(usersPage.row(user.email)).toHaveCount(0, { timeout: USERS_TIMEOUTS.ui });
    expect(await usersWithEmail(user.email)).toHaveLength(0);
  });

  test('TC-USR-135 - Delete another admin', async ({ usersPage, temp }) => {
    // The .env admin stays as the other active admin.
    const admin = await temp.create({ tag: 'delete-admin', role: 'admin' });
    await usersPage.reload();

    expect((await usersPage.deleteUser(admin.email))?.status(), 'deleted successfully').toBeLessThan(300);

    await expect(usersPage.row(admin.email)).toHaveCount(0, { timeout: USERS_TIMEOUTS.ui });
    expect(await usersWithEmail(admin.email)).toHaveLength(0);
  });

  test('TC-USR-136 - Double-click Delete confirm', async ({ page, usersPage, temp }) => {
    const user = await temp.create({ tag: 'delete-dbl' });
    await usersPage.reload();
    const writes = usersPage.countUserWrites();

    await usersPage.rowAction(user.email, 'delete').click();
    const res = await usersPage.withUserWrite(() => usersPage.confirmButton.dblclick());
    await page.waitForTimeout(2_000); // let a second request arrive, if any

    expect(res?.status(), 'deleted').toBeLessThan(300);
    expect(writes.requests.filter((r) => r.startsWith('DELETE')), 'single delete').toHaveLength(1);
    await expect(usersPage.toasts.getByText(/error|not found|failed/i), 'no error toast for the second click').toHaveCount(0);
  });

  test('TC-USR-137 - Delete user already deleted in another tab', async ({ usersPage, temp }) => {
    const user = await temp.create({ tag: 'delete-twice' });
    await usersPage.reload();
    await expect(usersPage.row(user.email)).toBeVisible();

    // 1. Delete in tab B (API); 2. delete the same user in tab A
    await deleteUserByEmail(user.email);
    const res = await usersPage.deleteUser(user.email);

    expect(res?.status(), "graceful 'not found' (404)").toBe(404);
    await expect(usersPage.toasts, "'not found' message").toContainText(USERS_TEXT.notFound, { timeout: USERS_TIMEOUTS.ui });
    await expect(usersPage.row(user.email), 'list refreshes').toHaveCount(0, { timeout: USERS_TIMEOUTS.ui });
  });

  test('TC-USR-138 - Delete while filters/search active', async ({ usersPage, temp }) => {
    const user = await temp.create({ tag: 'delete-filtered', status: 'suspended' });
    await usersPage.reload();
    await usersPage.filterStatus('Suspended');
    await expect(usersPage.row(user.email)).toBeVisible();
    const before = await usersPage.countNumber();

    expect((await usersPage.deleteUser(user.email))?.status()).toBeLessThan(300);

    await expect(usersPage.row(user.email)).toHaveCount(0, { timeout: USERS_TIMEOUTS.ui });
    await expect(usersPage.count, 'filtered count updates').toHaveText(countLabel(before - 1));
    expect(await usersPage.selectedLabel(usersPage.statusFilter), 'filter still applied').toBe('Suspended');
    for (const row of await usersPage.readRows()) expect(row.status, `${row.email} still matches the filter`).toBe('Suspended');
  });
});
