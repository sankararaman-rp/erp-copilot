import { test, expect, observe, openAppAs, openSecondAdminTab } from '../support/fixtures';
import { apiLogin, auditAddedSince, auditMark, rawRequest, signIn } from '../../dashboard/support/admin-api';
import { ADMIN } from '../../login/support/test-data';
import { deleteUserByEmail, findUser, listUsers, patchUser, testEmail } from '../support/users-api';
import { SEED, USERS_IDS, USERS_PATHS, USERS_TEXT, USERS_TIMEOUTS } from '../support/users-config';

test.describe('Users - Edit User', () => {
  test.beforeEach(async ({ usersPage }) => {
    await usersPage.openAsAdmin();
  });

  test('TC-USR-097 - Edit modal prefilled', async ({ usersPage }) => {
    const demo = (await listUsers()).find((u) => u.name === SEED.demoConsultant);
    test.skip(!demo, `${SEED.demoConsultant} is not in the seed data`);

    await usersPage.openEdit(demo!.email);

    await expect(usersPage.modalTitle).toHaveText('Edit user');
    await expect(usersPage.nameInput, 'current name').toHaveValue(demo!.name);
    await expect(usersPage.emailInput, 'current email').toHaveValue(demo!.email);
    expect(await usersPage.roleSelect.inputValue(), 'current role').toBe(demo!.role);
    await expect(usersPage.passwordInput, 'password not shown').toHaveCount(0);
    await expect(usersPage.modal.locator('input[type="password"]')).toHaveCount(0);
    await usersPage.cancelButton.click(); // seed user is never changed
  });

  test('TC-USR-098 - Edit full name', async ({ usersPage, temp }) => {
    const user = await temp.create({ tag: 'edit-name' });
    await usersPage.reload();
    await usersPage.openEdit(user.email);

    await usersPage.nameInput.fill('PW Auto Renamed');
    const res = await usersPage.submit();

    expect(res?.status(), 'saved').toBeLessThan(300);
    await expect(usersPage.toast(USERS_TEXT.updated)).toBeVisible();
    await expect(usersPage.row(user.email).getByTestId(USERS_IDS.rowName), 'updated immediately').toHaveText('PW Auto Renamed');
    await usersPage.reload();
    await expect(usersPage.row(user.email).getByTestId(USERS_IDS.rowName), 'updated after refresh').toHaveText('PW Auto Renamed');
  });

  test('TC-USR-099 - Edit email', async ({ usersPage, temp }) => {
    const user = await temp.create({ tag: 'edit-email' });
    const newEmail = temp.email('edit-email-new');
    await usersPage.reload();
    await usersPage.openEdit(user.email);

    await expect(usersPage.emailInput, 'Email can be changed in Edit').toBeEditable();
    await usersPage.emailInput.fill(newEmail);
    const res = await usersPage.submit();

    expect(res?.status(), 'saved').toBeLessThan(300);
    expect((await findUser(newEmail))?.id, 'email changed on the server').toBe(user.id);
    expect((await apiLogin({ email: newEmail, password: user.password })).status(), 'new email logs in').toBe(200);
    expect((await apiLogin({ email: user.email, password: user.password })).status(), 'old email rejected').not.toBe(200);
  });

  test('TC-USR-100 - Edit email to an existing email', async ({ usersPage, temp }) => {
    const user = await temp.create({ tag: 'edit-dup' });
    const other = await temp.create({ tag: 'edit-dup-other' });
    await usersPage.reload();
    await usersPage.openEdit(user.email);

    if (await usersPage.emailInput.isEditable()) {
      await usersPage.emailInput.fill(other.email);
      const res = await usersPage.submit();
      expect(res?.status() ?? 400, 'refused (4xx)').toBeGreaterThanOrEqual(400);
      await expect(usersPage.emailError.or(usersPage.toast(USERS_TEXT.duplicate)).first(), 'duplicate-email error').toHaveText(
        USERS_TEXT.duplicate,
      );
    } else {
      observe('Email is read-only in Edit user; the duplicate check was made against the API (PATCH /api/users/:id).');
      await usersPage.cancelButton.click();
      const res = await patchUser(user.id, { email: other.email });
      // Refused (4xx), or accepted without touching the email: both keep the emails unique.
      if (res.status() < 300) {
        expect((await findUser(user.email))?.email, `API ignored the duplicate email (${res.status()})`).toBe(user.email);
      } else {
        expect([400, 409, 422], `API refuses a duplicate email (${res.status()} ${await res.text()})`).toContain(res.status());
      }
    }
    expect((await findUser(user.email))?.id, 'nothing saved').toBe(user.id);
    expect((await listUsers()).filter((u) => u.email === other.email), 'still one user with that email').toHaveLength(1);
  });

  test('TC-USR-101 - Edit with invalid values', async ({ usersPage, temp }) => {
    const user = await temp.create({ tag: 'edit-invalid' });
    await usersPage.reload();
    await usersPage.openEdit(user.email);

    // Clear name
    await usersPage.nameInput.fill('');
    let res = await usersPage.submit(15_000);
    expect(res?.status() ?? 400, 'empty name refused').toBeGreaterThanOrEqual(400);
    expect(res?.status() ?? 400, 'no server error').toBeLessThan(500);
    await expect(usersPage.nameError, 'validation error on name').toHaveText(USERS_TEXT.nameInvalid);

    // Invalid email (when the field can be edited)
    if (await usersPage.emailInput.isEditable()) {
      await usersPage.nameInput.fill(user.name);
      await usersPage.emailInput.fill('not-an-email');
      res = await usersPage.submit(15_000);
      expect(res?.status() ?? 400, 'invalid email refused').toBeGreaterThanOrEqual(400);
      await expect(usersPage.emailError).toHaveText(USERS_TEXT.invalidEmail);
    } else {
      observe('Email is read-only in Edit user, so an invalid email cannot be entered.');
    }
    await usersPage.cancelButton.click();
    const saved = await findUser(user.email);
    expect(saved?.name, 'nothing saved').toBe(user.name);
  });

  test('TC-USR-102 - Promote User to Admin', async ({ browser, usersPage, temp }) => {
    const user = await temp.create({ tag: 'promote' });
    await usersPage.reload();
    await usersPage.openEdit(user.email);

    await usersPage.roleSelect.selectOption({ label: 'Admin' });
    const res = await usersPage.submit();

    expect(res?.status(), 'saved').toBeLessThan(300);
    await expect(usersPage.row(user.email).getByTestId(USERS_IDS.rowRole), 'Admin badge').toHaveText('Admin');
    const { page } = await openAppAs(browser, user, USERS_PATHS.users);
    try {
      await expect(page.getByTestId(USERS_IDS.table), 'user can open the admin console').toBeVisible({ timeout: USERS_TIMEOUTS.ready });
    } finally {
      await page.context().close();
    }
  });

  test('TC-USR-103 - Demote Admin to User', async ({ browser, usersPage, temp }) => {
    const admin = await temp.create({ tag: 'demote', role: 'admin' });
    // The test admin is signed in before the change (existing session).
    const existing = await signIn(admin);
    await usersPage.reload();
    await usersPage.openEdit(admin.email);

    await usersPage.roleSelect.selectOption({ label: 'User' });
    const res = await usersPage.submit();

    expect(res?.status(), 'saved').toBeLessThan(300);
    await expect(usersPage.row(admin.email).getByTestId(USERS_IDS.rowRole), 'User badge').toHaveText('User');
    // 403 (no longer an admin) or 401 (session ended by the role change): either way access is refused.
    expect([401, 403], 'admin API refused for the existing session').toContain((await rawRequest('GET', '/api/users', existing.token)).status());

    const { page } = await openAppAs(browser, admin, USERS_PATHS.chat);
    try {
      await page.goto(USERS_PATHS.users);
      await expect(
        page.getByTestId(USERS_IDS.accessDenied).or(page.getByTestId(USERS_IDS.composer)).first(),
        'admin console blocked',
      ).toBeVisible({ timeout: USERS_TIMEOUTS.ready });
      await expect(page.getByTestId(USERS_IDS.table)).toHaveCount(0);
    } finally {
      await page.context().close();
    }
  });

  test('TC-USR-104 - Cancel edit', async ({ usersPage, temp }) => {
    const user = await temp.create({ tag: 'edit-cancel' });
    await usersPage.reload();
    await usersPage.openEdit(user.email);
    const writes = usersPage.countUserWrites();

    await usersPage.nameInput.fill('PW Auto Should Not Save');
    await usersPage.roleSelect.selectOption({ label: 'Admin' });
    await usersPage.cancelButton.click();

    await expect(usersPage.modal).toBeHidden();
    expect(writes.requests, 'nothing sent').toEqual([]);
    const saved = await findUser(user.email);
    expect({ name: saved?.name, role: saved?.role }, 'no changes saved').toEqual({ name: user.name, role: 'user' });
  });

  test('TC-USR-105 - Edit Google/Apple user', async ({ usersPage, temp }) => {
    // Prefer a throwaway Google user. The API normally creates Email users only, so otherwise a seed
    // Google/Apple user (Priya Sharma / Rahul Iyer) is used: only its name is changed, and the original
    // name is put back at the end, even when the test fails. Its email is never changed.
    const email = testEmail('edit-sso');
    temp.track(email);
    await temp.create({ tag: 'edit-sso', email, provider: 'google' }).catch(() => undefined);
    let sso = await findUser(email);
    const throwaway = sso?.provider === 'google' || sso?.provider === 'apple';
    if (!throwaway) {
      const users = await listUsers();
      sso =
        users.find((u) => u.name === SEED.priyaSharma && (u.provider === 'google' || u.provider === 'apple')) ??
        users.find((u) => u.provider === 'google' || u.provider === 'apple');
    }
    test.skip(!sso, 'there is no Google/Apple sign-in user to edit');
    const target = sso!;
    observe(throwaway ? 'Edited a throwaway Google user.' : `Edited seed user ${target.name} (${target.provider}); its name is restored afterwards.`);
    const providerLabel = target.provider === 'google' ? 'Google' : 'Apple';
    const newName = 'PW Auto SSO Renamed';

    try {
      await usersPage.reload();
      await usersPage.openEdit(target.email);

      // 3. Email: locked, or editable. It is never changed here, so SSO sign-in is not put at risk.
      observe(
        (await usersPage.emailInput.isEditable())
          ? `Email can be edited for a ${providerLabel} user (not changed by this test).`
          : `Email is locked for a ${providerLabel} user.`,
      );
      await expect(usersPage.emailInput, 'email shown unchanged').toHaveValue(target.email);

      // 2. Change name
      await usersPage.nameInput.fill(newName);
      const res = await usersPage.submit();

      expect(res?.status(), 'name update works').toBeLessThan(300);
      const saved = await findUser(target.email);
      expect(saved?.name).toBe(newName);
      expect(saved?.provider, 'Sign-in method unchanged').toBe(target.provider);
      expect(saved?.email, 'email unchanged').toBe(target.email);
      await expect(usersPage.row(target.email).getByTestId(USERS_IDS.rowName)).toHaveText(newName);
      await expect(usersPage.row(target.email).getByTestId(USERS_IDS.rowProvider)).toHaveText(providerLabel);
    } finally {
      if (!throwaway) {
        const restore = await patchUser(target.id, { name: target.name });
        expect(restore.status(), `restore the name of ${target.email}`).toBeLessThan(300);
        expect((await findUser(target.email))?.name, 'seed user name restored').toBe(target.name);
      }
    }
  });

  test('TC-USR-106 - Save without changes', async ({ usersPage, temp }) => {
    const user = await temp.create({ tag: 'edit-nochange' });
    await usersPage.reload();
    const mark = await auditMark();
    await usersPage.openEdit(user.email);

    // The app may skip the request entirely ("No changes to save") or send one that changes nothing.
    // The toast is checked straight after the click: it disappears after a few seconds.
    const writes = usersPage.countUserWrites();
    const answer = usersPage.page.waitForResponse((r) => r.url().includes('/api/users/') && r.request().method() === 'PATCH', { timeout: 10_000 }).catch(() => null);
    await usersPage.saveButton.click();

    await expect(usersPage.toast(USERS_TEXT.noChanges).or(usersPage.toast(USERS_TEXT.updated)).first(), "'No changes' / saved message").toBeVisible({ timeout: USERS_TIMEOUTS.ui });
    await expect(usersPage.modal, 'modal closes').toBeHidden({ timeout: USERS_TIMEOUTS.ui });
    if (writes.requests.length) expect((await answer)?.status(), 'no error').toBeLessThan(300);
    else observe('Save without changes sent no request ("No changes to save").');
    await expect(usersPage.toasts.getByText(/error|failed|couldn.t/i), 'no error message').toHaveCount(0);
    const saved = await findUser(user.email);
    expect({ name: saved?.name, role: saved?.role, status: saved?.status }, 'data unchanged').toEqual({
      name: user.name,
      role: 'user',
      status: 'active',
    });
    const entries = (await auditAddedSince(mark, ADMIN.email)).filter((a) => a.detail.includes(user.email));
    expect(entries.map((a) => `${a.action}: ${a.detail}`), 'no misleading audit entry for an unchanged save').toEqual([]);
  });

  test('TC-USR-107 - Edit does not change other fields', async ({ usersPage, temp }) => {
    const user = await temp.create({ tag: 'edit-other', status: 'suspended' });
    await usersPage.reload();
    const before = (await usersPage.readRows()).find((r) => r.email.toLowerCase() === user.email)!;
    const apiBefore = await findUser(user.email);

    await usersPage.openEdit(user.email);
    await usersPage.nameInput.fill('PW Auto Name Only');
    expect((await usersPage.submit())?.status(), 'saved').toBeLessThan(300);

    await usersPage.reload();
    const after = (await usersPage.readRows()).find((r) => r.email.toLowerCase() === user.email)!;
    expect(after.name).toBe('PW Auto Name Only');
    expect(
      { status: after.status, provider: after.provider, lastSignIn: after.lastSignIn, chats: after.chats, role: after.role },
      'Status, Sign-in, Last sign-in, Chats unchanged',
    ).toEqual({ status: before.status, provider: before.provider, lastSignIn: before.lastSignIn, chats: before.chats, role: before.role });
    const apiAfter = await findUser(user.email);
    expect({ status: apiAfter?.status, provider: apiAfter?.provider, lastLogin: apiAfter?.lastLogin }).toEqual({
      status: apiBefore?.status,
      provider: apiBefore?.provider,
      lastLogin: apiBefore?.lastLogin,
    });
  });

  test('TC-USR-108 - Concurrent edits in two tabs', async ({ browser, usersPage, temp }) => {
    const user = await temp.create({ tag: 'edit-concurrent' });
    await usersPage.reload();
    const tabB = await openSecondAdminTab(browser);
    try {
      // 1. Open the same user's Edit in two admin tabs
      await usersPage.openEdit(user.email);
      await tabB.openEdit(user.email);

      // 2. Save different names in each
      await usersPage.nameInput.fill('PW Auto Tab A');
      expect((await usersPage.submit())?.status(), 'tab A saved').toBeLessThan(300);
      await tabB.nameInput.fill('PW Auto Tab B');
      const resB = await tabB.submit();

      if (resB && resB.status() === 409) {
        observe('Second save got a conflict message.');
        await expect(tabB.toasts, 'conflict message').not.toBeEmpty();
      } else {
        expect(resB?.status(), 'tab B saved (last write wins)').toBeLessThan(300);
      }
      const final = (await findUser(user.email))?.name;
      await usersPage.reload();
      await expect(usersPage.row(user.email).getByTestId(USERS_IDS.rowName), 'list shows the final value after refresh').toHaveText(final!);
    } finally {
      await tabB.page.context().close();
    }
  });

  test('TC-USR-109 - Edit a user deleted elsewhere', async ({ page, usersPage, temp }) => {
    const user = await temp.create({ tag: 'edit-deleted' });
    await usersPage.reload();
    const serverErrors: number[] = [];
    page.on('response', (r) => {
      if (r.status() >= 500) serverErrors.push(r.status());
    });

    // 1. Open Edit in tab A; 2. delete the same user elsewhere (tab B / API)
    await usersPage.openEdit(user.email);
    await deleteUserByEmail(user.email);

    // 3. Save in tab A
    await usersPage.nameInput.fill('PW Auto Ghost');
    const res = await usersPage.submit();

    expect(res?.status(), "graceful 'User not found' (404)").toBe(404);
    await expect(usersPage.toasts, "'User not found' message").toContainText(USERS_TEXT.notFound, { timeout: USERS_TIMEOUTS.ui });
    expect(serverErrors, 'no 500 error').toEqual([]);
    // The app may close the modal itself after the 404; close it only if it is still open.
    if (await usersPage.modal.isVisible()) await usersPage.cancelButton.click({ timeout: 5_000 }).catch(() => {});
    await usersPage.reload();
    await expect(usersPage.row(user.email), 'list refreshes without the deleted user').toHaveCount(0);
  });
});
