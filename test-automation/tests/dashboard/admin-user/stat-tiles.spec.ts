import { test, expect } from '../support/fixtures';
import { createTestUser, deleteTestUser, getSnapshot } from '../support/admin-api';
import { editWorkspace, mockSnapshot, workspaceCounts } from '../support/mocks';
import { DASH_TIMEOUTS, SIGNALS, TILE_NAMES, type TileName } from '../support/dashboard-config';

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
const asNumber = (text: string | undefined) => Number((text ?? '').replace(/[^\d]/g, '') || 0);

test.describe('Admin Dashboard - Stat Tiles', () => {
  test('TC-008 - Users tile matches the Users page total and admin count', async ({ adminDashboard, adminPages }) => {
    await adminDashboard.openAsAdmin();
    const tileTotal = await adminDashboard.tileNumber('users');
    const tileAdmins = await adminDashboard.adminCountInLabel();

    const pageTotal = await adminPages.userCount();
    const pageAdmins = await adminPages.userCount({ role: 'Admin' });

    expect(tileTotal, 'Users tile = users on the Users page').toBe(pageTotal);
    expect(tileAdmins, '"(N admin)" = users with the Admin role').toBe(pageAdmins);
  });

  test('TC-009 - Suspended tile matches suspended users', async ({ adminDashboard, adminPages }) => {
    await adminDashboard.openAsAdmin();
    const tile = await adminDashboard.tileNumber('suspended');

    const suspended = await adminPages.userCount({ status: 'Suspended' });

    expect(tile, 'Suspended tile = users with status Suspended').toBe(suspended);
  });

  test('TC-010 - Agents tile matches the Agents page', async ({ adminDashboard, adminPages }) => {
    await adminDashboard.openAsAdmin();
    const tile = await adminDashboard.tileNumber('agents');

    const agents = await adminPages.agentsTable();

    expect(tile, 'Agents tile = agents on the Agents page').toBe(agents.length);
  });

  test('TC-011 - Documents tile matches the documents count', async ({ page, adminDashboard, adminPages }) => {
    await adminDashboard.openAsAdmin();
    const tile = await adminDashboard.tileNumber('documents');
    const stored = await workspaceCounts(page);

    const agents = await adminPages.agentsTable();
    const perAgent = sum(agents.map((a) => asNumber(a.Documents)));

    expect(tile, 'Documents tile = documents in the workspace').toBe(stored.docs);
    expect.soft(tile, 'Documents tile = sum of the Documents column on the Agents page').toBe(perAgent);
  });

  test('TC-012 - Chats tile counts chats of all users', async ({ adminDashboard, adminPages }) => {
    await adminDashboard.openAsAdmin();
    const tile = await adminDashboard.tileNumber('chats');

    const users = await adminPages.usersTable();
    const perUser = users.map((u) => `${u.User?.split('\n')[1] ?? u.User}: ${u.Chats}`);
    const total = sum(users.map((u) => asNumber(u.Chats)));

    expect(tile, `Chats tile = chats of every user (${perUser.join(', ')})`).toBe(total);
  });

  test('TC-013 - Companies tile matches ERP Data', async ({ adminDashboard, adminPages }) => {
    await adminDashboard.openAsAdmin();
    const tile = await adminDashboard.tileNumber('companies');

    const onErpData = await adminPages.collectionCount('Companies');
    const inDatabase = (await getSnapshot()).tables.companies.length;

    expect(tile, 'Companies tile = ERP Data > Companies').toBe(onErpData);
    expect(tile, 'Companies tile = companies in the database').toBe(inDatabase);
  });

  test('TC-014 - AI signals tile equals the sum of the three signal cards', async ({ adminDashboard }) => {
    await adminDashboard.openAsAdmin();

    const tile = await adminDashboard.tileNumber('aiSignals');
    const cards: number[] = [];
    for (const key of SIGNALS) cards.push(await adminDashboard.signalNumber(key));

    expect(tile, `AI signals = ${cards.join(' + ')}`).toBe(sum(cards));
  });

  test('TC-015 - Users and Suspended tiles update after a user is suspended', async ({ adminDashboard, adminPages }) => {
    const user = await createTestUser('suspend-tile');
    try {
      await adminDashboard.openAsAdmin();
      const users = await adminDashboard.tileNumber('users');
      const suspended = await adminDashboard.tileNumber('suspended');

      await adminPages.toggleUserStatus(user.email); // Suspend
      await adminDashboard.goto();
      await adminDashboard.reload();
      expect(await adminDashboard.tileNumber('suspended'), 'Suspended goes up by 1').toBe(suspended + 1);
      expect(await adminDashboard.tileNumber('users'), 'Users total unchanged').toBe(users);

      await adminPages.toggleUserStatus(user.email); // Activate
      await adminDashboard.goto();
      await adminDashboard.reload();
      expect(await adminDashboard.tileNumber('suspended'), 'Suspended back after reactivation').toBe(suspended);
      expect(await adminDashboard.tileNumber('users'), 'Users total unchanged').toBe(users);
    } finally {
      await deleteTestUser(user);
    }
  });

  test('TC-016 - Admin count label updates when a user is promoted', async ({ adminDashboard, adminPages }) => {
    const user = await createTestUser('promote-tile');
    try {
      await adminDashboard.openAsAdmin();
      const users = await adminDashboard.tileNumber('users');
      const admins = await adminDashboard.adminCountInLabel();

      await adminPages.setUserRole(user.email, 'Admin');
      await adminDashboard.goto();
      await adminDashboard.reload();

      expect(await adminDashboard.adminCountInLabel(), `label shows "(${admins + 1} admin)"`).toBe(admins + 1);
      expect(await adminDashboard.tileNumber('users'), 'Users total unchanged').toBe(users);
    } finally {
      await deleteTestUser(user);
    }
  });

  test('TC-017 - Tiles show 0 when a module has no records', async ({ page, adminDashboard }) => {
    // Empty ERP database (this page only) and no documents in the workspace.
    await mockSnapshot(page, (tables) => {
      for (const name of Object.keys(tables)) tables[name] = [];
    });
    await adminDashboard.openAsAdmin();
    await editWorkspace(page, 'state.docs = [];');
    await adminDashboard.waitReady();

    for (const name of ['companies', 'aiSignals', 'documents'] as const) {
      await expect(adminDashboard.tile(name), `"${name}" tile shows 0`).toHaveText('0');
    }
    for (const key of SIGNALS) await expect(adminDashboard.signalCount(key), `"${key}" card shows 0`).toHaveText('0');
    for (const name of TILE_NAMES) {
      await expect(adminDashboard.tile(name), `"${name}" tile is not blank / NaN / undefined`).toHaveText(/^\d[\d,]*$/);
    }
  });

  test('TC-019 - Tiles fail gracefully when the stats API errors', async ({ page, adminDashboard }) => {
    await adminDashboard.openAsAdmin();

    // The tiles come from two requests: /api/users (Users, Suspended) and /api/data/snapshot
    // (Companies, AI signals, signal cards). Each is blocked in turn.
    const cases = [
      { blocked: '/api/users', affected: ['users', 'suspended'] as TileName[] },
      { blocked: '/api/data/snapshot', affected: ['companies', 'aiSignals'] as TileName[] },
    ];
    for (const { blocked, affected } of cases) {
      await test.step(`${blocked} blocked`, async () => {
        const pattern = `**${blocked}`;
        await page.route(pattern, (route) => route.abort('failed'));
        await page.reload();
        await expect(adminDashboard.stats).toBeVisible({ timeout: DASH_TIMEOUTS.ready });

        // An error banner with Retry is shown, and the affected tiles show a placeholder, not 0.
        await expect.soft(adminDashboard.loadError, 'an error is shown').toBeVisible({ timeout: DASH_TIMEOUTS.ready });
        await expect.soft(adminDashboard.retryLoad, 'a Retry button is shown').toBeVisible();
        for (const name of TILE_NAMES) {
          await expect.soft(adminDashboard.tile(name), `"${name}" tile has no NaN / undefined`).not.toHaveText(/NaN|undefined|null|^\s*$/);
        }
        for (const name of affected) {
          await expect.soft(adminDashboard.tile(name), `"${name}" shows a placeholder, not a number`).not.toHaveText(/^\s*\d/);
        }
        if (blocked === '/api/data/snapshot') {
          for (const key of SIGNALS) {
            await expect.soft(adminDashboard.signalCount(key), `"${key}" card shows a placeholder, not 0`).not.toHaveText(/^\s*\d/);
          }
        }

        // The rest of the dashboard still works.
        expect.soft((await adminDashboard.recentEntries()).length, 'Recent activity still works').toBeGreaterThan(0);
        await expect.soft(adminDashboard.briefingButton, 'AI Command Center still works').toBeEnabled();

        // Once the request works again, Retry loads the data without a page reload.
        await page.unroute(pattern);
        await adminDashboard.retryLoad.click();
        await expect.soft(adminDashboard.loadError, 'banner goes away after Retry').toHaveCount(0, { timeout: DASH_TIMEOUTS.ready });
        for (const name of affected) {
          await expect.soft(adminDashboard.tile(name), `"${name}" shows a number after Retry`).toHaveText(/^\s*\d/, {
            timeout: DASH_TIMEOUTS.ready,
          });
        }
      });
    }
  });
});
