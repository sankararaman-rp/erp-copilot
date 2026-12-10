import { test, expect } from '../support/fixtures';
import type { UsersPage } from '../support/users.page';
import { countLabel, deleteLeftoverTestUsers, expectedEmails, TEST_PASSWORD } from '../support/users-api';
import { SEED, USERS_TIMEOUTS } from '../support/users-config';

type RoleLabel = 'All roles' | 'Admin' | 'User';
type StatusLabel = 'All statuses' | 'Active' | 'Suspended';

const roleValue = (label: RoleLabel) => (label === 'Admin' ? 'admin' : label === 'User' ? 'user' : undefined);
const statusValue = (label: StatusLabel) => (label === 'Active' ? 'active' : label === 'Suspended' ? 'suspended' : undefined);

/**
 * Applies the filters and checks the list against GET /api/users. `named` are the seed users the
 * test case lists; when `exact` is set they must be the ONLY users shown. `literalCount` is the
 * count the test case states for the seed data.
 */
async function filterAndCheck(
  usersPage: UsersPage,
  filter: { role?: RoleLabel; status?: StatusLabel; search?: string },
  named: string[] = [],
  literalCount?: number,
) {
  if (filter.role) await usersPage.filterRole(filter.role);
  if (filter.status) await usersPage.filterStatus(filter.status);
  if (filter.search !== undefined) await usersPage.searchFor(filter.search);
  const expected = await expectedEmails({
    role: filter.role && roleValue(filter.role),
    status: filter.status && statusValue(filter.status),
    search: filter.search,
  });
  await usersPage.expectEmails(expected, `list for ${JSON.stringify(filter)}`);
  const names = await usersPage.visibleNames();
  for (const name of named) expect.soft(names, `${name} is listed`).toContain(name);
  if (literalCount !== undefined) {
    expect.soft(await usersPage.countText(), 'count (seed data)').toBe(countLabel(literalCount));
    expect.soft(names.sort(), 'exactly the users the test case lists').toEqual([...named].sort());
  }
  return names;
}

test.describe('Users - Filters', () => {
  test.beforeAll(async () => {
    await deleteLeftoverTestUsers(); // lists must match the seed data
  });

  test.beforeEach(async ({ usersPage }) => {
    await usersPage.openAsAdmin();
  });

  test('TC-USR-042 - Role filter options', async ({ usersPage }) => {
    expect(await usersPage.optionLabels(usersPage.roleFilter)).toEqual(['All roles', 'Admin', 'User']);
    expect(await usersPage.selectedLabel(usersPage.roleFilter), "default 'All roles'").toBe('All roles');
  });

  test('TC-USR-043 - Filter Role = Admin', async ({ usersPage }) => {
    await filterAndCheck(usersPage, { role: 'Admin' }, [SEED.aishaAdmin, SEED.erpAdmin], 2);
  });

  test('TC-USR-044 - Filter Role = User', async ({ usersPage }) => {
    await filterAndCheck(
      usersPage,
      { role: 'User' },
      [SEED.rahulIyer, SEED.demoConsultant, SEED.priyaSharma, SEED.samSuspended, SEED.rpSankararaman],
      5,
    );
  });

  test('TC-USR-045 - Reset Role to All roles', async ({ usersPage }) => {
    const all = await usersPage.visibleEmails();
    await filterAndCheck(usersPage, { role: 'Admin' });

    await usersPage.filterRole('All roles');

    await usersPage.expectEmails(all, 'all users shown');
    expect.soft(await usersPage.countText(), 'All 7 users (seed data)').toBe('7 users');
  });

  test('TC-USR-046 - Status filter options', async ({ usersPage }) => {
    expect(await usersPage.optionLabels(usersPage.statusFilter)).toEqual(['All statuses', 'Active', 'Suspended']);
    expect(await usersPage.selectedLabel(usersPage.statusFilter), "default 'All statuses'").toBe('All statuses');
  });

  test('TC-USR-047 - Filter Status = Active', async ({ usersPage }) => {
    await filterAndCheck(
      usersPage,
      { status: 'Active' },
      [SEED.rahulIyer, SEED.priyaSharma, SEED.rpSankararaman, SEED.erpAdmin],
      4,
    );
  });

  test('TC-USR-048 - Filter Status = Suspended', async ({ usersPage }) => {
    await filterAndCheck(usersPage, { status: 'Suspended' }, [SEED.aishaAdmin, SEED.demoConsultant, SEED.samSuspended], 3);
  });

  test('TC-USR-049 - Role = Admin + Status = Suspended', async ({ usersPage }) => {
    await filterAndCheck(usersPage, { role: 'Admin', status: 'Suspended' }, [SEED.aishaAdmin], 1);
  });

  test('TC-USR-050 - Role = Admin + Status = Active', async ({ usersPage }) => {
    await filterAndCheck(usersPage, { role: 'Admin', status: 'Active' }, [SEED.erpAdmin], 1);
  });

  test('TC-USR-051 - Role = User + Status = Active', async ({ usersPage }) => {
    await filterAndCheck(
      usersPage,
      { role: 'User', status: 'Active' },
      [SEED.rahulIyer, SEED.priyaSharma, SEED.rpSankararaman],
      3,
    );
  });

  test('TC-USR-052 - Search + Role + Status combined', async ({ usersPage }) => {
    await filterAndCheck(
      usersPage,
      { role: 'User', status: 'Suspended', search: 'demo' },
      [SEED.demoConsultant, SEED.samSuspended],
      2,
    );
  });

  test('TC-USR-053 - Combined filters with no result', async ({ usersPage }) => {
    await filterAndCheck(usersPage, { role: 'Admin', search: 'priya' });

    await expect(usersPage.rows).toHaveCount(0);
    await expect(usersPage.empty, 'empty state').toBeVisible();
    await expect(usersPage.count).toHaveText('0 users');
  });

  test('TC-USR-054 - Count label singular/plural', async ({ usersPage }) => {
    // 1 result
    await filterAndCheck(usersPage, { role: 'Admin', status: 'Active' });
    await expect(usersPage.count).toHaveText(countLabel(await usersPage.rows.count()));
    await expect(usersPage.count, "'1 user' (singular)").toHaveText('1 user');
    // 0 results
    await usersPage.searchFor('zzzz-no-match');
    await expect(usersPage.count, "'0 users'").toHaveText('0 users');
    // many
    await usersPage.clearSearch();
    await usersPage.filterRole('All roles');
    await usersPage.filterStatus('All statuses');
    const n = await usersPage.rows.count();
    expect(n).toBeGreaterThan(1);
    await expect(usersPage.count, "'N users'").toHaveText(`${n} users`);
  });

  test('TC-USR-055 - Filtered list refreshes after status change', async ({ usersPage, temp }) => {
    // A throwaway active user stands in for Priya Sharma, so the seed data never changes.
    const user = await temp.create({ tag: 'filter-suspend' });
    // Full reload so the list includes the user just created through the API.
    await usersPage.reload();
    await filterAndCheck(usersPage, { status: 'Active' });
    const before = await usersPage.countNumber();
    await expect(usersPage.row(user.email)).toBeVisible();

    const res = await usersPage.toggleStatus(user.email);
    expect(res?.status(), 'suspend saved').toBeLessThan(300);

    await expect(usersPage.row(user.email), 'user disappears from the Active view').toHaveCount(0, { timeout: USERS_TIMEOUTS.ui });
    await expect(usersPage.count, 'count decreases by 1').toHaveText(countLabel(before - 1));
    expect(await usersPage.selectedLabel(usersPage.statusFilter), 'filter still applied').toBe('Active');
  });

  test('TC-USR-056 - Filtered list after adding a user', async ({ usersPage, temp }) => {
    await filterAndCheck(usersPage, { role: 'Admin' });
    const email = temp.email('filter-add');

    await usersPage.addUserOk({ name: 'PW Auto filter add', email, role: 'User', password: TEST_PASSWORD });

    await expect(usersPage.row(email), 'new User not shown under Admin filter').toHaveCount(0);
    await usersPage.filterRole('All roles');
    await expect(usersPage.row(email), 'appears under All roles').toBeVisible();
    await usersPage.filterRole('User');
    await expect(usersPage.row(email), 'appears under User').toBeVisible();
  });

  test('TC-USR-057 - Filters after page refresh', async ({ usersPage }) => {
    await filterAndCheck(usersPage, { role: 'Admin', status: 'Active' });

    await usersPage.reload();

    const role = (await usersPage.selectedLabel(usersPage.roleFilter)) as RoleLabel;
    const status = (await usersPage.selectedLabel(usersPage.statusFilter)) as StatusLabel;
    test.info().annotations.push({
      type: 'observation',
      description: role === 'Admin' && status === 'Active' ? 'Filters persist after F5.' : `Filters reset after F5 (${role}, ${status}).`,
    });
    const expected = await expectedEmails({ role: roleValue(role), status: statusValue(status) });
    await usersPage.expectEmails(expected, `data shown matches the dropdown labels (${role}, ${status})`);
  });

  test('TC-USR-058 - Keyboard operation of filter dropdowns', async ({ page, usersPage }) => {
    // 1. Tab to Role dropdown
    await usersPage.search.focus();
    await page.keyboard.press('Tab');
    await expect(usersPage.roleFilter, 'Role dropdown reachable by Tab').toBeFocused();

    // 2. Arrow keys + Enter
    await page.keyboard.press('ArrowDown');
    if ((await usersPage.roleFilter.inputValue()) === 'all') {
      // Browsers that open the list on a key press instead of changing the value
      await page.keyboard.press('Enter');
    }
    await expect.poll(() => usersPage.roleFilter.inputValue(), { message: 'Admin chosen by keyboard' }).toBe('admin');
    await usersPage.expectEmails(await expectedEmails({ role: 'admin' }), 'list filters accordingly');

    await page.keyboard.press('Tab');
    await expect(usersPage.statusFilter, 'Status dropdown reachable by Tab').toBeFocused();
  });
});
