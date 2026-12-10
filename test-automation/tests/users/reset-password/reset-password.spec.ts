import { test, expect, observe, openAppAs } from '../support/fixtures';
import { adminSession, apiLogin, getAudit, isTokenValid, rawRequest, signIn } from '../../dashboard/support/admin-api';
import { UsersPage } from '../support/users.page';
import { findUser, listUsers } from '../support/users-api';
import { SEED, USERS_IDS, USERS_PATHS, USERS_TIMEOUTS } from '../support/users-config';

/** Same rule as Add user: at least 10 characters with a letter and a number. */
const meetsPolicy = (password: string) => password.length >= 10 && /[a-z]/i.test(password) && /\d/.test(password);

test.describe('Users - Reset Password', () => {
  test.beforeEach(async ({ usersPage }) => {
    await usersPage.openAsAdmin();
  });

  test('TC-USR-119 - Reset password visible only for Email users', async ({ usersPage }) => {
    const providers = new Map((await listUsers()).map((u) => [u.email.toLowerCase(), u.provider]));

    for (const row of await usersPage.readRows()) {
      const email = providers.get(row.email.toLowerCase()) === 'email';
      if (email) expect(row.actions, `${row.name} (Email) has Reset password`).toContain('Reset password');
      else expect(row.actions, `${row.name} (${row.provider}) has no Reset password`).not.toContain('Reset password');
    }
    const rows = await usersPage.readRows();
    for (const name of [SEED.rahulIyer, SEED.priyaSharma]) {
      const row = rows.find((r) => r.name === name);
      if (row) expect.soft(row.actions, `${name} has no Reset password`).not.toContain('Reset password');
    }
  });

  test('TC-USR-120 - Reset password flow', async ({ usersPage, temp }) => {
    const user = await temp.create({ tag: 'reset-flow', name: 'PW Auto Reset Flow' });
    await usersPage.reload();

    await usersPage.rowAction(user.email, 'resetPassword').click();
    await expect(usersPage.confirmModal, 'confirmation dialog').toBeVisible();
    await expect(usersPage.confirmMessage, 'dialog names the user').toContainText(user.name);
    const res = await usersPage.withUserWrite(() => usersPage.confirmButton.click());

    expect(res?.status(), 'reset saved').toBeLessThan(300);
    await expect(usersPage.confirmModal).toBeHidden();
    await expect(usersPage.toasts, 'success message').toContainText(`Temporary password for ${user.email}`, {
      timeout: USERS_TIMEOUTS.ui,
    });
  });

  test('TC-USR-121 - Login after reset', async ({ usersPage, temp }) => {
    const user = await temp.create({ tag: 'reset-login' });
    await usersPage.reload();

    const temporary = await usersPage.resetPassword(user.email);

    expect((await apiLogin({ email: user.email, password: temporary })).status(), 'new password works').toBe(200);
    expect((await apiLogin(user)).status(), 'old password rejected').not.toBe(200);
  });

  test('TC-USR-122 - Reset password policy validation', async ({ usersPage, temp }) => {
    const user = await temp.create({ tag: 'reset-policy' });
    await usersPage.reload();
    await usersPage.rowAction(user.email, 'resetPassword').click();
    const passwordField = usersPage.confirmModal.locator('input[type="password"], input[name*="password" i]');

    if ((await passwordField.count()) > 0) {
      // The admin types the new password: weak ones must be refused.
      for (const weak of ['Abcdefg12', 'Abcdefghijkl', '123456789012']) {
        await passwordField.first().fill(weak);
        const res = await usersPage.withUserWrite(() => usersPage.confirmButton.click(), 10_000);
        expect(res?.status() ?? 400, `"${weak}" refused`).toBeGreaterThanOrEqual(400);
      }
      await usersPage.confirmCancel.click();
    } else {
      // The server generates the password: it must meet the same policy.
      observe('Reset password generates a temporary password; the admin does not type one.');
      await usersPage.confirmCancel.click();
      const temporary = await usersPage.resetPassword(user.email);
      expect(meetsPolicy(temporary), `temporary password "${'*'.repeat(temporary.length)}" meets the policy (>=10 chars, letter + number)`).toBe(true);
    }
  });

  test('TC-USR-123 - Reset for suspended user', async ({ usersPage, temp }) => {
    // A throwaway suspended user stands in for Sam Suspended, so the seed data never changes.
    const user = await temp.create({ tag: 'reset-suspended', status: 'suspended' });
    await usersPage.reload();

    const temporary = await usersPage.resetPassword(user.email);

    const res = await apiLogin({ email: user.email, password: temporary });
    expect(res.status(), 'login still blocked').not.toBe(200);
    expect(await res.text(), 'blocked because suspended').toMatch(/suspend|inactive|disabled|admin/i);
    expect((await findUser(user.email))?.status, 'status stays Suspended').toBe('suspended');
    await usersPage.reload();
    await expect(usersPage.row(user.email).getByTestId(USERS_IDS.rowStatus)).toHaveText('Suspended');
  });

  test('TC-USR-124 - Reset own admin password', async ({ browser, temp }) => {
    // Done by a throwaway admin on its own row, so the .env admin's password never changes.
    const admin = await temp.create({ tag: 'reset-own', role: 'admin' });
    const { page } = await openAppAs(browser, admin, USERS_PATHS.users);
    try {
      const own = new UsersPage(page);
      await own.waitReady();

      const temporary = await own.resetPassword(admin.email);

      // Current session: either still usable or clearly sent to sign-in, never a broken page.
      await page.reload();
      await expect(
        page.getByTestId(USERS_IDS.table).or(page.getByTestId('input-email')).first(),
        'current session handled clearly',
      ).toBeVisible({ timeout: USERS_TIMEOUTS.ready });
      observe(
        (await page.getByTestId('input-email').isVisible())
          ? 'After resetting their own password the admin is signed out.'
          : 'After resetting their own password the admin stays signed in.',
      );
      // Log out and log in with the new password
      expect((await apiLogin({ email: admin.email, password: temporary })).status(), 'new password works').toBe(200);
      expect((await apiLogin(admin)).status(), 'old password rejected').not.toBe(200);
    } finally {
      await page.context().close();
    }
  });

  test('TC-USR-125 - Reset invalidates existing sessions', async ({ usersPage, temp }) => {
    const user = await temp.create({ tag: 'reset-sessions' });
    // 1. User logged in elsewhere
    const session = await signIn(user);
    expect(await isTokenValid(session.token)).toBe(true);
    await usersPage.reload();

    // 2. Admin resets their password
    await usersPage.resetPassword(user.email);

    // 3. User refreshes: the old session ends
    await expect
      .poll(() => isTokenValid(session.token), { message: 'old session ends', timeout: 10_000 })
      .toBe(false);
  });

  test('TC-USR-126 - Cancel reset', async ({ usersPage, temp }) => {
    const user = await temp.create({ tag: 'reset-cancel' });
    await usersPage.reload();
    const writes = usersPage.countUserWrites();

    await usersPage.rowAction(user.email, 'resetPassword').click();
    await expect(usersPage.confirmModal).toBeVisible();
    await usersPage.confirmCancel.click();

    await expect(usersPage.confirmModal).toBeHidden();
    expect(writes.requests, 'nothing sent').toEqual([]);
    expect((await apiLogin(user)).status(), 'old password still works').toBe(200);
  });

  test('TC-USR-127 - Password not exposed', async ({ page, usersPage, temp }) => {
    const user = await temp.create({ tag: 'reset-exposed' });
    await usersPage.reload();
    const consoleText: string[] = [];
    page.on('console', (m) => consoleText.push(m.text()));
    const bodies: { url: string; body: string }[] = [];
    page.on('response', async (r) => {
      if (r.url().includes('/api/')) bodies.push({ url: r.url(), body: await r.text().catch(() => '') });
    });

    const temporary = await usersPage.resetPassword(user.email);
    await usersPage.reload();

    // Only the reset answer itself may carry the temporary password (shown to the admin by design).
    const leaks = bodies.filter((b) => !b.url.includes('/reset-password') && b.body.includes(temporary)).map((b) => b.url);
    expect(leaks, 'no other response contains the password').toEqual([]);
    expect(consoleText.filter((t) => t.includes(temporary)), 'not written to the console').toEqual([]);
    const audit = JSON.stringify(await getAudit());
    expect(audit.includes(temporary), 'not in the audit log').toBe(false);
    const list = await (await rawRequest('GET', '/api/users', (await adminSession()).token)).text();
    expect(list.includes(temporary), 'not in the users list').toBe(false);
    expect(list, 'no password / reset token fields in the users list').not.toMatch(/"(password|passwordHash|hash|resetToken|tempPassword)"\s*:/i);
  });
});
