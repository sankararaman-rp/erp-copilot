import type { Locator, Response } from '@playwright/test';
import { test, expect, newCleanPage, observe, openAppAs } from '../support/fixtures';
import { LoginPage } from '../../login/support/login.page';
import { INVALID_EMAILS } from '../../login/support/test-data';
import { apiLogin } from '../../dashboard/support/admin-api';
import type { UsersPage } from '../support/users.page';
import { countLabel, deleteUserByEmail, findUser, postUser, TEST_PASSWORD, usersWithEmail } from '../support/users-api';
import { USERS_IDS, USERS_PATHS, USERS_TEXT, USERS_TIMEOUTS } from '../support/users-config';

/** The Add user request was refused: no request (browser validation) or a 4xx, never a 5xx. */
async function expectRefused(res: Response | null, what: string): Promise<void> {
  if (res) {
    expect(res.status(), `${what}: server refuses with 4xx (${await res.text()})`).toBeGreaterThanOrEqual(400);
    expect(res.status(), `${what}: no server error`).toBeLessThan(500);
  }
}

/** Validation error shown on `field`, modal still open, and no user with `email` was created. */
async function expectFieldError(usersPage: UsersPage, field: Locator, message: RegExp, email: string): Promise<void> {
  await expect(field, 'validation error next to the field').toBeVisible({ timeout: USERS_TIMEOUTS.ui });
  await expect(field).toHaveText(message);
  await expect(usersPage.modal, 'modal stays open').toBeVisible();
  expect(await usersWithEmail(email), 'user not created').toHaveLength(0);
}

const validName = 'PW Auto Add';

test.describe('Users - Add User', () => {
  test.beforeEach(async ({ usersPage }) => {
    await usersPage.openAsAdmin();
  });

  test('TC-USR-059 - Open Add user modal', async ({ usersPage }) => {
    await usersPage.openAdd();

    await expect(usersPage.modalTitle).toHaveText('Add user');
    await expect(usersPage.modal.getByLabel('Full name'), 'Full name').toBeVisible();
    await expect(usersPage.modal.getByLabel('Email'), 'Email').toBeVisible();
    await expect(usersPage.roleSelect, 'Role').toBeVisible();
    expect(await usersPage.selectedLabel(usersPage.roleSelect), 'Role default User').toBe('User');
    await expect(usersPage.modal, 'Sign-in method note').toContainText('Sign-in method');
    await expect(usersPage.modal.getByLabel('Password'), 'Password').toBeVisible();
    await expect(usersPage.modal.getByText(USERS_TEXT.passwordHint), 'password hint').toBeVisible();
    await expect(usersPage.cancelButton).toHaveText('Cancel');
    await expect(usersPage.saveButton).toHaveText('Add user');
  });

  test('TC-USR-060 - Form fields blank on open (no autofill)', async ({ usersPage }) => {
    await usersPage.openAdd();

    await expect(usersPage.emailInput, 'Email is empty').toHaveValue('');
    await expect(usersPage.passwordInput, 'Password is empty').toHaveValue('');
    await expect(usersPage.nameInput, 'Full name is empty').toHaveValue('');
    // Browsers fill saved credentials into email + password fields unless told not to. The empty
    // values above are the check; the autocomplete hints are recorded as notes only.
    observe(
      `autocomplete hints: email="${await usersPage.emailInput.getAttribute('autocomplete')}", password="${await usersPage.passwordInput.getAttribute('autocomplete')}"`,
    );
  });

  test('TC-USR-061 - Create user with User role', async ({ usersPage, temp }) => {
    const before = await usersPage.countNumber();
    const email = temp.email('add-user');

    await usersPage.addUserOk({ name: 'PW Auto User Role', email, role: 'User', password: TEST_PASSWORD });

    await expect(usersPage.toast(USERS_TEXT.added), 'success message').toBeVisible();
    const row = (await usersPage.readRows()).find((r) => r.email.toLowerCase() === email);
    expect(row, 'new row is listed').toBeDefined();
    expect(row).toMatchObject({ name: 'PW Auto User Role', role: 'User', provider: 'Email', status: 'Active', lastSignIn: 'Never', chats: '0' });
    await expect(usersPage.count, 'count +1').toHaveText(countLabel(before + 1));
  });

  test('TC-USR-062 - Create user with Admin role', async ({ browser, usersPage, temp }) => {
    const email = temp.email('add-admin');

    await usersPage.addUserOk({ name: 'PW Auto Admin Role', email, role: 'Admin', password: TEST_PASSWORD });

    await expect(usersPage.row(email).getByTestId(USERS_IDS.rowRole), 'Admin badge').toHaveText('Admin');
    // New admin can log in and open the admin console.
    const { page } = await openAppAs(browser, { email, password: TEST_PASSWORD }, USERS_PATHS.users);
    try {
      await expect(page.getByTestId(USERS_IDS.table), 'new admin opens the admin console').toBeVisible({ timeout: USERS_TIMEOUTS.ready });
    } finally {
      await page.context().close();
    }
  });

  test('TC-USR-063 - Newly created user can log in', async ({ browser, usersPage, temp }) => {
    const email = temp.email('add-login');
    await usersPage.addUserOk({ name: 'PW Auto Login', email, role: 'User', password: TEST_PASSWORD });

    // 1-2. Log in with the new user's email / password (login form, own browser)
    const page = await newCleanPage(browser);
    try {
      const login = new LoginPage(page);
      await login.goto();
      await login.loginAs({ email, password: TEST_PASSWORD });
      await expect(page.getByTestId(USERS_IDS.composer), 'User role lands in the chat workspace').toBeVisible({ timeout: USERS_TIMEOUTS.ready });
    } finally {
      await page.context().close();
    }

    await usersPage.reload();
    const row = (await usersPage.readRows()).find((r) => r.email.toLowerCase() === email);
    expect(row?.lastSignIn, 'Last sign-in updates').toMatch(/^(Just now|\d+ min ago)$/);
  });

  test('TC-USR-064 - Full name required', async ({ usersPage, temp }) => {
    const email = temp.email('no-name');
    const res = await usersPage.addUser({ name: '', email, password: TEST_PASSWORD });
    await expectRefused(res, 'empty name');
    await expectFieldError(usersPage, usersPage.nameError, USERS_TEXT.required, email);
  });

  test('TC-USR-065 - Full name with only spaces', async ({ usersPage, temp }) => {
    const email = temp.email('space-name');
    const res = await usersPage.addUser({ name: '   ', email, password: TEST_PASSWORD });
    await expectRefused(res, 'blank name');
    await expectFieldError(usersPage, usersPage.nameError, USERS_TEXT.required, email);
  });

  test('TC-USR-066 - Full name length boundaries', async ({ usersPage, temp }) => {
    const maxAttr = await (async () => {
      await usersPage.openAdd();
      const max = Number((await usersPage.nameInput.getAttribute('maxlength')) ?? 0);
      await usersPage.cancelButton.click();
      return max;
    })();
    expect(maxAttr, 'Full name has a maximum length').toBeGreaterThan(0);

    // 1 character: accepted, or refused with a clear message (no 500).
    const oneEmail = temp.email('name-1');
    const one = await usersPage.addUser({ name: 'A', email: oneEmail, password: TEST_PASSWORD });
    if (one && one.status() < 300) observe('A 1-character name is accepted.');
    else {
      await expectRefused(one, '1-character name');
      await expect(usersPage.nameError, 'clear message for 1 character').toHaveText(USERS_TEXT.nameLength);
      observe(`A 1-character name is refused: "${await usersPage.nameError.innerText()}".`);
      await usersPage.cancelButton.click();
    }

    // Maximum allowed: accepted.
    const maxEmail = temp.email('name-max');
    const maxName = 'Pw Max ' + 'n'.repeat(maxAttr - 7);
    await usersPage.addUserOk({ name: maxName, email: maxEmail, password: TEST_PASSWORD });
    await expect(usersPage.row(maxEmail).getByTestId(USERS_IDS.rowName)).toHaveText(maxName);

    // Max + 1: the field stops typing at the limit, or a clear message is shown.
    await usersPage.openAdd();
    await usersPage.nameInput.fill(maxName + 'x');
    expect((await usersPage.nameInput.inputValue()).length, 'UI keeps the name at the limit').toBeLessThanOrEqual(maxAttr);
    await usersPage.cancelButton.click();
    // ... and the server refuses it too, without a 500.
    const overEmail = temp.email('name-over');
    const api = await postUser({ name: maxName + 'x', email: overEmail, role: 'user', provider: 'email', password: TEST_PASSWORD });
    expect(api.status(), `API refuses ${maxAttr + 1} characters with 4xx (${await api.text()})`).toBeGreaterThanOrEqual(400);
    expect(api.status(), 'no 500 error').toBeLessThan(500);
  });

  test('TC-USR-067 - Full name with special characters', async ({ usersPage, temp }) => {
    for (const [i, name] of ["Anne-Marie O'Neil", 'Renée Zoë Đặng', "D'Souza-Smith Jr."].entries()) {
      const email = temp.email(`special-name${i}`);
      await usersPage.addUserOk({ name, email, password: TEST_PASSWORD });
      await expect(usersPage.row(email).getByTestId(USERS_IDS.rowName), 'displayed exactly as entered').toHaveText(name);
    }
  });

  test('TC-USR-068 - XSS in Full name', async ({ page, usersPage, temp }) => {
    const dialogs: string[] = [];
    page.on('dialog', async (d) => {
      dialogs.push(d.message());
      await d.dismiss();
    });
    const payload = '<img src=x onerror="window.__pwXss=1">';
    const email = temp.email('xss-name');

    await usersPage.addUserOk({ name: payload, email, password: TEST_PASSWORD });

    const executed = () => page.evaluate(() => !!(window as unknown as { __pwXss?: number }).__pwXss);
    // 3. Users list, Audit log, Dashboard
    await expect(usersPage.row(email).getByTestId(USERS_IDS.rowName), 'shown as plain text').toHaveText(payload);
    await page.goto(USERS_PATHS.audit);
    await expect(page.getByTestId(USERS_IDS.auditTable)).toBeVisible({ timeout: USERS_TIMEOUTS.ready });
    await page.goto(USERS_PATHS.dashboard);
    await expect(page.getByTestId(USERS_IDS.dashboardStats)).toBeVisible({ timeout: USERS_TIMEOUTS.ready });
    expect(await executed(), 'no script execution anywhere').toBe(false);
    expect(dialogs, 'no alert').toEqual([]);
    expect(await page.locator('img[src="x"]').count(), 'no HTML injected').toBe(0);
    expect((await findUser(email))?.name, 'stored as plain text').toBe(payload);
  });

  test('TC-USR-069 - Email required', async ({ usersPage }) => {
    const res = await usersPage.addUser({ name: validName, email: '', password: TEST_PASSWORD });
    await expectRefused(res, 'empty email');
    await expect(usersPage.emailError, 'validation error on Email').toHaveText(USERS_TEXT.required, { timeout: USERS_TIMEOUTS.ui });
    await expect(usersPage.modal).toBeVisible();
  });

  test('TC-USR-070 - Invalid email formats', async ({ usersPage }) => {
    test.setTimeout(240_000);
    const before = (await usersPage.visibleEmails()).length;
    await usersPage.openAdd();
    await usersPage.fillForm({ name: validName, password: TEST_PASSWORD });

    for (const email of INVALID_EMAILS) {
      await usersPage.emailInput.fill(email);
      const res = await usersPage.submit(15_000);
      await expectRefused(res, `"${email}"`);
      await expect(usersPage.emailError, `"${email}" rejected with a clear email-format message`).toHaveText(USERS_TEXT.invalidEmail, {
        timeout: USERS_TIMEOUTS.ui,
      });
    }
    await usersPage.cancelButton.click();
    await usersPage.reload();
    expect((await usersPage.visibleEmails()).length, 'nothing created').toBe(before);
  });

  test('TC-USR-071 - Duplicate email', async ({ usersPage, temp }) => {
    const existing = await temp.create({ tag: 'dup' });
    await usersPage.reload();

    const res = await usersPage.addUser({ name: validName, email: existing.email, password: TEST_PASSWORD });

    await expectRefused(res, 'duplicate email');
    await expect(usersPage.emailError.or(usersPage.toast(USERS_TEXT.duplicate)).first(), "'Email already exists'").toHaveText(
      USERS_TEXT.duplicate,
      { timeout: USERS_TIMEOUTS.ui },
    );
    expect(await usersWithEmail(existing.email), 'no duplicate row').toHaveLength(1);
  });

  test('TC-USR-072 - Duplicate email with different case', async ({ usersPage, temp }) => {
    const existing = await temp.create({ tag: 'dupcase' });
    await usersPage.reload();

    const res = await usersPage.addUser({ name: validName, email: existing.email.toUpperCase(), password: TEST_PASSWORD });

    await expectRefused(res, 'duplicate email in upper case');
    await expect(usersPage.emailError.or(usersPage.toast(USERS_TEXT.duplicate)).first()).toHaveText(USERS_TEXT.duplicate, {
      timeout: USERS_TIMEOUTS.ui,
    });
    expect(await usersWithEmail(existing.email), 'rejected as duplicate (case-insensitive)').toHaveLength(1);
  });

  test('TC-USR-073 - Email with surrounding spaces', async ({ usersPage, temp }) => {
    const email = temp.email('spaces');

    await usersPage.addUserOk({ name: validName, email: `  ${email}  `, password: TEST_PASSWORD });

    const saved = await findUser(email);
    expect(saved?.email, 'saved trimmed').toBe(email);
    expect((await apiLogin({ email, password: TEST_PASSWORD })).status(), 'login works with the trimmed email').toBe(200);
  });

  test('TC-USR-074 - Email stored in lowercase', async ({ usersPage, temp }) => {
    const email = temp.email('mixedcase');
    const mixed = email.replace('pw.auto.', 'pw.auto.MiXeD.').replace('@example.com', '@Example.COM');
    temp.track(mixed);

    await usersPage.addUserOk({ name: validName, email: mixed, password: TEST_PASSWORD });

    const shown = await usersPage.row(mixed.toLowerCase()).or(usersPage.row(mixed)).first().getByTestId(USERS_IDS.rowEmail).innerText();
    const login = await apiLogin({ email: mixed.toLowerCase(), password: TEST_PASSWORD });
    expect(
      shown === mixed.toLowerCase() || login.status() === 200,
      `email saved lowercase ("${shown}") or login is case-insensitive (status ${login.status()})`,
    ).toBe(true);
    expect(login.status(), 'login with lowercase works').toBe(200);
  });

  test('TC-USR-075 - Re-use email of a deleted user', async ({ usersPage, temp }) => {
    const old = await temp.create({ tag: 'reuse' });
    // 1. Delete the test user
    await deleteUserByEmail(old.email);
    expect(await usersWithEmail(old.email)).toHaveLength(0);
    await usersPage.reload();

    // 2. Add a new user with the same email
    await usersPage.addUserOk({ name: 'PW Auto Reused', email: old.email, password: TEST_PASSWORD });

    expect(await usersWithEmail(old.email), 'new user created').toHaveLength(1);
  });

  test('TC-USR-076 - Password required', async ({ usersPage, temp }) => {
    const email = temp.email('no-pw');
    const res = await usersPage.addUser({ name: validName, email, password: '' });
    await expectRefused(res, 'empty password');
    await expectFieldError(usersPage, usersPage.passwordError, USERS_TEXT.required, email);
  });

  test('TC-USR-077 - Password 9 characters (below min)', async ({ usersPage, temp }) => {
    const email = temp.email('pw9');
    const res = await usersPage.addUser({ name: validName, email, password: 'Abcdefg12' });
    await expectRefused(res, '9-character password');
    await expectFieldError(usersPage, usersPage.passwordError, USERS_TEXT.passwordPolicy, email);
  });

  test('TC-USR-078 - Password exactly 10 characters', async ({ usersPage, temp }) => {
    const email = temp.email('pw10');
    await usersPage.addUserOk({ name: validName, email, password: 'Abcdefgh12' });
    expect(await findUser(email), 'user created').toBeDefined();
  });

  test('TC-USR-079 - Password letters only', async ({ usersPage, temp }) => {
    const email = temp.email('pw-letters');
    const res = await usersPage.addUser({ name: validName, email, password: 'Abcdefghijkl' });
    await expectRefused(res, 'letters-only password');
    await expectFieldError(usersPage, usersPage.passwordError, /number|digit/i, email);
  });

  test('TC-USR-080 - Password numbers only', async ({ usersPage, temp }) => {
    const email = temp.email('pw-digits');
    const res = await usersPage.addUser({ name: validName, email, password: '123456789012' });
    await expectRefused(res, 'numbers-only password');
    await expectFieldError(usersPage, usersPage.passwordError, /letter/i, email);
  });

  test('TC-USR-081 - Password with special characters', async ({ usersPage, temp }) => {
    const email = temp.email('pw-symbols');
    const password = 'P@ss#w0rd!$%^&*()';

    await usersPage.addUserOk({ name: validName, email, password });

    expect((await apiLogin({ email, password })).status(), 'login works with the exact password').toBe(200);
  });

  test('TC-USR-082 - Very long password', async ({ usersPage, temp }) => {
    const email = temp.email('pw128');
    const password = ('Aa1' + 'x'.repeat(125)).slice(0, 128);

    const res = await usersPage.addUser({ name: validName, email, password });

    expect(res?.status() ?? 400, 'no 500 error').toBeLessThan(500);
    if (res && res.status() < 300) {
      observe('A 128-character password is accepted.');
      expect((await apiLogin({ email, password })).status(), 'login works').toBe(200);
    } else {
      await expect(usersPage.passwordError, 'clear max-length message').toHaveText(/72|bytes|long|max/i, { timeout: USERS_TIMEOUTS.ui });
      observe(`A 128-character password is refused: "${await usersPage.passwordError.innerText()}".`);
    }
  });

  test('TC-USR-083 - Password over 72 bytes (bcrypt truncation)', async ({ usersPage, temp }) => {
    const email = temp.email('pw80');
    const password = 'Bcrypt1' + 'y'.repeat(73); // 80 characters

    const res = await usersPage.addUser({ name: validName, email, password });

    if (res && res.status() < 300) {
      const altered = password.slice(0, -5) + 'ZZZZZ';
      expect((await apiLogin({ email, password: altered })).status(), 'login with the altered password fails').not.toBe(200);
    } else {
      await expectRefused(res, '80-character password');
      await expect(usersPage.passwordError, 'max length (72 bytes) enforced').toHaveText(/72|bytes|long|max/i, { timeout: USERS_TIMEOUTS.ui });
      expect(await usersWithEmail(email)).toHaveLength(0);
    }
  });

  test('TC-USR-084 - Password with leading/trailing spaces', async ({ usersPage, temp }) => {
    const email = temp.email('pw-spaces');
    const password = ' Welcome1234 ';

    const res = await usersPage.addUser({ name: validName, email, password });

    if (res && res.status() < 300) {
      // Spaces kept: the exact password (with spaces) must sign in.
      expect((await apiLogin({ email, password })).status(), 'exact password (with spaces) signs in - no silent mismatch').toBe(200);
    } else {
      await expectRefused(res, 'password with spaces');
      await expect(usersPage.passwordError, 'clear message at creation').toBeVisible({ timeout: USERS_TIMEOUTS.ui });
    }
  });

  test('TC-USR-085 - Password field masked', async ({ usersPage }) => {
    await usersPage.openAdd();
    await usersPage.passwordInput.fill('Secret12345');

    await expect(usersPage.passwordInput, 'shown as dots').toHaveAttribute('type', 'password');
    await expect(usersPage.modal.getByText('Secret12345'), 'value not visible in plain text').toHaveCount(0);
  });

  test('TC-USR-086 - Role dropdown options', async ({ usersPage }) => {
    await usersPage.openAdd();

    expect(await usersPage.optionLabels(usersPage.roleSelect)).toEqual(['User', 'Admin']);
    expect(await usersPage.selectedLabel(usersPage.roleSelect), 'default User').toBe('User');
  });

  test('TC-USR-087 - Cancel closes without saving', async ({ usersPage, temp }) => {
    const before = await usersPage.countText();
    const email = temp.email('cancel');
    const writes = usersPage.countUserWrites();
    await usersPage.openAdd();
    await usersPage.fillForm({ name: validName, email, password: TEST_PASSWORD });

    await usersPage.cancelButton.click();

    await expect(usersPage.modal, 'modal closes').toBeHidden();
    expect(writes.requests, 'nothing sent').toEqual([]);
    await expect(usersPage.count, 'count unchanged').toHaveText(before);
    expect(await usersWithEmail(email), 'no user created').toHaveLength(0);
  });

  test('TC-USR-088 - Close (X) icon', async ({ usersPage, temp }) => {
    const email = temp.email('close-x');
    await usersPage.openAdd();
    await usersPage.fillForm({ name: validName, email, password: TEST_PASSWORD });

    await usersPage.closeButton.click();

    await expect(usersPage.modal, 'modal closes').toBeHidden();
    expect(await usersWithEmail(email), 'no user created').toHaveLength(0);
  });

  test('TC-USR-089 - Esc key and backdrop click', async ({ page, usersPage, temp }) => {
    const email = temp.email('esc');
    // 1. Esc
    await usersPage.openAdd();
    await usersPage.fillForm({ name: validName, email, password: TEST_PASSWORD });
    await page.keyboard.press('Escape');
    await expect(usersPage.modal, 'Esc closes the modal').toBeHidden();

    // 2. Click outside
    await usersPage.openAdd();
    await usersPage.fillForm({ name: validName, email, password: TEST_PASSWORD });
    await page.mouse.click(5, 5);
    const closed = await usersPage.modal.isHidden();
    observe(`Backdrop click ${closed ? 'closes' : 'does not close'} the modal.`);
    if (!closed) await usersPage.cancelButton.click();

    expect(await usersWithEmail(email), 'no user created').toHaveLength(0);
  });

  test('TC-USR-090 - Form resets after cancel', async ({ usersPage, temp }) => {
    await usersPage.openAdd();
    await usersPage.fillForm({ name: validName, email: temp.email('reset-form'), role: 'Admin', password: TEST_PASSWORD });
    await usersPage.cancelButton.click();

    await usersPage.openAdd();

    await expect(usersPage.nameInput).toHaveValue('');
    await expect(usersPage.emailInput).toHaveValue('');
    await expect(usersPage.passwordInput).toHaveValue('');
    expect(await usersPage.selectedLabel(usersPage.roleSelect), 'Role back to User').toBe('User');
  });

  test('TC-USR-091 - Inline validation & focus', async ({ usersPage }) => {
    const before = await usersPage.countText();
    await usersPage.openAdd();

    const res = await usersPage.submit(15_000);

    if (res) observe(`Empty form was sent to the server (${res.status()}); errors came back from the server.`);
    await expectRefused(res, 'empty form');
    await expect(usersPage.nameError, 'error next to Full name').toBeVisible({ timeout: USERS_TIMEOUTS.ui });
    await expect(usersPage.emailError, 'error next to Email').toBeVisible();
    await expect(usersPage.passwordError, 'error next to Password').toBeVisible();
    await expect(usersPage.nameInput, 'focus moves to the first invalid field').toBeFocused();
    await expect(usersPage.modal, 'not submitted: modal stays open').toBeVisible();
    await usersPage.cancelButton.click();
    await expect(usersPage.count).toHaveText(before);
  });

  test('TC-USR-092 - Double-click Add user', async ({ usersPage, temp }) => {
    const email = temp.email('dblclick');
    const writes = usersPage.countUserWrites();
    await usersPage.openAdd();
    await usersPage.fillForm({ name: validName, email, password: TEST_PASSWORD });

    const res = await usersPage.withUserWrite(() => usersPage.saveButton.dblclick());

    expect(res?.status(), 'user created').toBeLessThan(300);
    await expect(usersPage.modal).toBeHidden({ timeout: USERS_TIMEOUTS.ui });
    await usersPage.page.waitForTimeout(2_000); // let a second request arrive, if any
    expect(await usersWithEmail(email), 'only one user created').toHaveLength(1);
    expect(writes.requests.filter((r) => r.startsWith('POST')), 'button disabled while submitting: one request').toHaveLength(1);
    await expect(usersPage.toasts.getByText(USERS_TEXT.duplicate), 'no duplicate-email error').toHaveCount(0);
  });

  test('TC-USR-093 - Submit with Enter key', async ({ usersPage, temp }) => {
    const email = temp.email('enter');
    await usersPage.openAdd();
    await usersPage.fillForm({ name: validName, email, password: TEST_PASSWORD });

    const res = await usersPage.withUserWrite(() => usersPage.passwordInput.press('Enter'));

    expect(res?.status(), 'form submits').toBeLessThan(300);
    await expect(usersPage.modal).toBeHidden({ timeout: USERS_TIMEOUTS.ui });
    expect(await usersWithEmail(email), 'user created once').toHaveLength(1);
  });

  test('TC-USR-094 - Server error during create', async ({ page, usersPage, temp }) => {
    const email = temp.email('offline');
    await usersPage.openAdd();
    await usersPage.fillForm({ name: validName, email, password: TEST_PASSWORD });

    await page.context().setOffline(true);
    try {
      await usersPage.saveButton.click();
      await expect(usersPage.toasts, 'error message').toContainText(USERS_TEXT.offline, { timeout: USERS_TIMEOUTS.ui });
      await expect(usersPage.modal, 'modal stays open').toBeVisible();
      await expect(usersPage.nameInput, 'entered data retained').toHaveValue(validName);
      await expect(usersPage.emailInput).toHaveValue(email);
      await expect(usersPage.row(email), 'no partial row').toHaveCount(0);
    } finally {
      await page.context().setOffline(false);
    }
    expect(await usersWithEmail(email), 'nothing saved').toHaveLength(0);
  });

  test('TC-USR-095 - Sign-in method note', async ({ usersPage }) => {
    await usersPage.openAdd();

    await expect(usersPage.modal).toContainText('Sign-in method');
    await expect(usersPage.modal.getByText(USERS_TEXT.signInNote)).toBeVisible();
  });

  test('TC-USR-096 - Add while search is active', async ({ usersPage, temp }) => {
    await usersPage.searchFor('priya');
    const email = temp.email('test-five');

    await usersPage.addUserOk({ name: 'PW Auto Test Five', email, password: TEST_PASSWORD });

    const query = await usersPage.search.inputValue();
    const shown = await usersPage.visibleEmails();
    expect(new Set(shown).size, 'no duplicate rows').toBe(shown.length);
    expect(await usersPage.countNumber(), 'count matches the rows').toBe(shown.length);
    if (query) {
      expect(shown, 'list stays consistent with the search').not.toContain(email);
    } else {
      observe('Search was cleared after adding a user.');
      expect(shown, 'new user shown in the full list').toContain(email);
    }
  });
});
