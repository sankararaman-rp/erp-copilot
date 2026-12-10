import { test, expect } from '../support/fixtures';
import { ADMIN } from '../../login/support/test-data';
import { auditAddedSince, auditMark, type AuditEntry } from '../../dashboard/support/admin-api';
import { AdminDashboardPage } from '../../dashboard/support/admin-dashboard.page';
import { TEST_PASSWORD } from '../support/users-api';
import { USERS_TIMEOUTS } from '../support/users-config';

/** Audit entries about `email` added since `mark`, made by the .env admin. */
async function entriesFor(mark: Set<string>, email: string): Promise<AuditEntry[]> {
  return (await auditAddedSince(mark, ADMIN.email)).filter((a) => a.detail.toLowerCase().includes(email.toLowerCase()));
}

test.describe('Users - Audit & Integration', () => {
  test.beforeEach(async ({ usersPage }) => {
    await usersPage.openAsAdmin();
  });

  test('TC-USR-144 - Audit entry for Add user', async ({ usersPage, temp }) => {
    const mark = await auditMark();
    const email = temp.email('audit-add');
    const started = Date.now();

    await usersPage.addUserOk({ name: 'PW Auto Audit Add', email, password: TEST_PASSWORD });

    const entries = await entriesFor(mark, email);
    const created = entries.filter((a) => /creat/i.test(a.action));
    expect(created, "one 'user created' entry").toHaveLength(1);
    expect(created[0].actor.toLowerCase(), 'actor is the admin email').toBe(ADMIN.email.toLowerCase());
    expect(created[0].detail, 'target user').toContain(email);
    expect(created[0].ts, 'timestamp of the action').toBeGreaterThanOrEqual(started - 60_000);
    expect(created[0].ts).toBeLessThanOrEqual(Date.now() + 60_000);
  });

  test('TC-USR-145 - Audit entries for Edit/Suspend/Activate/Reset/Delete', async ({ usersPage, temp }) => {
    test.setTimeout(240_000);
    const user = await temp.create({ tag: 'audit-actions' });
    await usersPage.reload();
    const mark = await auditMark();

    // Edit (role change, so there is a before/after)
    await usersPage.openEdit(user.email);
    await usersPage.roleSelect.selectOption({ label: 'Admin' });
    expect((await usersPage.submit())?.status(), 'edit saved').toBeLessThan(300);
    // Suspend, Activate
    expect((await usersPage.toggleStatus(user.email))?.status(), 'suspend saved').toBeLessThan(300);
    await expect(usersPage.rowAction(user.email, 'toggleStatus')).toHaveText('Activate', { timeout: USERS_TIMEOUTS.ui });
    expect((await usersPage.toggleStatus(user.email))?.status(), 'activate saved').toBeLessThan(300);
    await expect(usersPage.rowAction(user.email, 'toggleStatus')).toHaveText('Suspend', { timeout: USERS_TIMEOUTS.ui });
    // Reset password, Delete
    await usersPage.resetPassword(user.email);
    expect((await usersPage.deleteUser(user.email))?.status(), 'delete saved').toBeLessThan(300);

    const entries = await entriesFor(mark, user.email);
    const expected: [string, RegExp][] = [
      ['Edit', /role|updat|edit/i],
      ['Suspend', /suspend/i],
      ['Activate', /activat/i],
      ['Reset password', /password|reset/i],
      ['Delete', /delet/i],
    ];
    for (const [what, action] of expected) {
      const found = entries.filter((a) => action.test(a.action));
      expect(found, `one '${what}' entry (all: ${entries.map((a) => a.action).join(', ')})`).toHaveLength(1);
      expect(found[0].actor.toLowerCase(), `${what}: actor`).toBe(ADMIN.email.toLowerCase());
      expect(typeof found[0].ts, `${what}: time`).toBe('number');
    }
    const edit = entries.find((a) => /role|updat|edit/i.test(a.action))!;
    expect.soft(edit.detail, 'edit entry shows before/after').toMatch(/→|->|from .* to|admin/i);
  });

  test('TC-USR-146 - Failed actions not logged as success', async ({ usersPage, temp }) => {
    const existing = await temp.create({ tag: 'audit-dup' });
    await usersPage.reload();
    const mark = await auditMark();

    const res = await usersPage.addUser({ name: 'PW Auto Dup', email: existing.email, password: TEST_PASSWORD });
    expect(res?.status() ?? 400, 'duplicate refused').toBeGreaterThanOrEqual(400);

    const entries = await entriesFor(mark, existing.email);
    const created = entries.filter((a) => /creat/i.test(a.action) && !/fail|denied|reject/i.test(a.action + a.detail));
    expect(created, "no 'user created' entry for a failed add").toEqual([]);
  });

  test('TC-USR-147 - Dashboard reflects user changes', async ({ page, usersPage, temp }) => {
    test.setTimeout(240_000);
    const dashboard = new AdminDashboardPage(page);
    // 1. Note Dashboard user totals
    await dashboard.goto();
    const users0 = await dashboard.tileNumber('users');
    const suspended0 = await dashboard.tileNumber('suspended');

    // 2. Add two, suspend one, delete the other
    await usersPage.goto();
    const a = temp.email('dash-a');
    const b = temp.email('dash-b');
    await usersPage.addUserOk({ name: 'PW Auto Dash A', email: a, password: TEST_PASSWORD });
    await usersPage.addUserOk({ name: 'PW Auto Dash B', email: b, password: TEST_PASSWORD });
    await dashboard.goto();
    expect(await dashboard.tileNumber('users'), 'users +2 after adding').toBe(users0 + 2);

    await usersPage.goto();
    expect((await usersPage.toggleStatus(a))?.status()).toBeLessThan(300);
    await dashboard.goto();
    expect(await dashboard.tileNumber('suspended'), 'suspended +1 after suspending').toBe(suspended0 + 1);

    await usersPage.goto();
    expect((await usersPage.deleteUser(b))?.status()).toBeLessThan(300);

    // 3. Re-check Dashboard
    await dashboard.goto();
    expect(await dashboard.tileNumber('users'), 'users total after add x2 / delete x1').toBe(users0 + 1);
    expect(await dashboard.tileNumber('suspended'), 'suspended total').toBe(suspended0 + 1);
  });

  test('TC-USR-148 - Audit log has no secrets', async ({ usersPage, temp }) => {
    const mark = await auditMark();
    const email = temp.email('audit-secrets');
    await usersPage.addUserOk({ name: 'PW Auto Secrets', email, password: TEST_PASSWORD });
    const temporary = await usersPage.resetPassword(email);

    const entries = await auditAddedSince(mark);
    const text = JSON.stringify(entries);
    expect(entries.length, 'add / reset were audited').toBeGreaterThan(0);
    expect(text.includes(TEST_PASSWORD), 'no password').toBe(false);
    expect(text.includes(temporary), 'no temporary password').toBe(false);
    expect(text, 'no password hashes').not.toMatch(/\$2[aby]\$\d{2}\$|\$argon2|pbkdf2/i);
    expect(text, 'no reset tokens').not.toMatch(/"(token|resetToken|password|hash)"\s*:/i);
  });
});
