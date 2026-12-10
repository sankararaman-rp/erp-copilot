import { test, expect, openAppAs } from '../support/fixtures';
import { ADMIN } from '../../login/support/test-data';
import { adminSession, rawRequest, signIn } from '../../dashboard/support/admin-api';
import { UsersPage } from '../support/users.page';
import { deleteLeftoverTestUsers, findUser, listUsers } from '../support/users-api';
import { RUN_DESTRUCTIVE_ADMIN_TESTS, USERS_PATHS, USERS_TEXT, USERS_TIMEOUTS } from '../support/users-config';

test.describe('Users - Admin Safeguards', () => {
  test('TC-USR-139 - Cannot suspend own account', async ({ usersPage }) => {
    await usersPage.openAsAdmin();
    const suspend = usersPage.rowAction(ADMIN.email, 'toggleStatus');
    const writes = usersPage.countUserWrites();

    await expect(suspend, 'Suspend disabled').toBeDisabled();
    await expect(suspend, 'tooltip explains why').toHaveAttribute('title', USERS_TEXT.selfProtection);
    await suspend.click({ force: true }).catch(() => {});

    await usersPage.page.waitForTimeout(1_000);
    expect(writes.requests, 'not clickable: nothing sent').toEqual([]);
    expect((await findUser(ADMIN.email))?.status).toBe('active');
  });

  test('TC-USR-140 - Cannot delete own account', async ({ usersPage }) => {
    await usersPage.openAsAdmin();
    const del = usersPage.rowAction(ADMIN.email, 'delete');

    await expect(del, 'Delete disabled').toBeDisabled();
    const look = await del.evaluate((el) => ({ opacity: Number(getComputedStyle(el).opacity), cursor: getComputedStyle(el).cursor }));
    expect(look.opacity < 1 || look.cursor === 'not-allowed', `greyed out (opacity ${look.opacity}, cursor ${look.cursor})`).toBe(true);
    await del.click({ force: true }).catch(() => {});
    await expect(usersPage.confirmModal, 'no delete dialog').toHaveCount(0);
  });

  test('TC-USR-141 - Self-protection enforced in API', async ({ temp }) => {
    // A throwaway admin acts on itself, so the .env admin is never at risk if the API lets it through.
    const admin = await temp.create({ tag: 'self-api', role: 'admin' });
    const { token, user } = await signIn(admin);

    const suspend = await rawRequest('PATCH', `/api/users/${user.id}`, token, { status: 'suspended' });
    const del = await rawRequest('DELETE', `/api/users/${user.id}`, token);

    expect([400, 403, 409, 422], `suspend own account refused (${suspend.status()} ${await suspend.text()})`).toContain(suspend.status());
    expect([400, 403, 409, 422], `delete own account refused (${del.status()} ${await del.text()})`).toContain(del.status());
    const after = await findUser(admin.email);
    expect(after, 'account still exists').toBeDefined();
    expect(after?.status, 'account unaffected').toBe('active');
  });

  test('TC-USR-142 - Cannot demote own role', async ({ browser, temp }) => {
    // A throwaway admin edits its own row, so the .env admin never loses its role.
    const admin = await temp.create({ tag: 'self-demote', role: 'admin' });
    const { page } = await openAppAs(browser, admin, USERS_PATHS.users);
    try {
      const own = new UsersPage(page);
      await own.waitReady();
      await own.openEdit(admin.email);

      if (await own.roleSelect.isDisabled()) {
        // Role field disabled: nothing more to try.
      } else {
        await own.roleSelect.selectOption({ label: 'User' });
        const res = await own.submit(15_000);
        expect(res?.status() ?? 400, 'save rejected').toBeGreaterThanOrEqual(400);
        await expect(own.roleError.or(own.toast(USERS_TEXT.selfProtection)).first(), 'message explains why').toHaveText(
          /own admin role|yourself|your own/i,
          { timeout: USERS_TIMEOUTS.ui },
        );
      }
      expect((await findUser(admin.email))?.role, 'still Admin').toBe('admin');
    } finally {
      await page.context().close();
    }
  });

  test('TC-USR-143 - At least one active admin always remains', async ({ usersPage }) => {
    await deleteLeftoverTestUsers();
    const activeAdmins = (await listUsers()).filter((u) => u.role === 'admin' && u.status === 'active');
    test.skip(
      activeAdmins.length !== 1,
      `needs exactly one active admin (found ${activeAdmins.map((a) => a.email).join(', ')})`,
    );
    const only = activeAdmins[0];
    expect(only.email.toLowerCase(), 'the only active admin is the .env admin').toBe(ADMIN.email.toLowerCase());

    // UI: the only active admin cannot be suspended or deleted.
    await usersPage.openAsAdmin();
    await expect(usersPage.rowAction(only.email, 'toggleStatus'), 'Suspend blocked').toBeDisabled();
    await expect(usersPage.rowAction(only.email, 'delete'), 'Delete blocked').toBeDisabled();
    await usersPage.openEdit(only.email);
    if (!(await usersPage.roleSelect.isDisabled())) {
      await usersPage.roleSelect.selectOption({ label: 'User' });
      const res = await usersPage.submit(15_000);
      expect(res?.status() ?? 400, 'demote blocked').toBeGreaterThanOrEqual(400);
      await expect(usersPage.roleError, 'message explains why').toBeVisible({ timeout: USERS_TIMEOUTS.ui });
    }
    await usersPage.cancelButton.click().catch(() => {});

    // API: suspend / demote / delete of the only active admin.
    if (!RUN_DESTRUCTIVE_ADMIN_TESTS) {
      test.info().annotations.push({
        type: 'observation',
        description: 'API part not run: set RUN_DESTRUCTIVE_ADMIN_TESTS=1 in .env (it targets the .env admin).',
      });
    } else {
      const { token } = await adminSession();
      for (const [what, method, body] of [
        ['suspend', 'PATCH', { status: 'suspended' }],
        ['demote', 'PATCH', { role: 'user' }],
        ['delete', 'DELETE', undefined],
      ] as const) {
        const res = await rawRequest(method, `/api/users/${only.id}`, token, body);
        expect([400, 403, 409, 422], `${what} the only active admin is blocked (${res.status()} ${await res.text()})`).toContain(res.status());
      }
    }
    const after = await findUser(only.email);
    expect({ role: after?.role, status: after?.status }, 'system keeps >= 1 active admin').toEqual({ role: 'admin', status: 'active' });
  });
});
