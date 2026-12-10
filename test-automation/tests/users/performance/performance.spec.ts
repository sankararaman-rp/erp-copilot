import { test, expect, observe } from '../support/fixtures';
import { trackPageErrors } from '../../login/support/network';
import { findUser, listUsers } from '../support/users-api';
import { USERS_IDS, USERS_TEXT, USERS_TIMEOUTS } from '../support/users-config';

/** How long the simulated cold start holds the users list (Render free tier wakes in ~30-50 s). */
const COLD_START_DELAY_MS = 30_000;

test.describe('Users - Performance', () => {
  test('TC-USR-167 - Page load time', async ({ page, usersPage }) => {
    // 1. Warm the server (and this browser) first
    await usersPage.openAsAdmin();
    const total = (await listUsers()).length;

    const started = Date.now();
    await page.reload();
    await expect(usersPage.count).toHaveText(`${total} ${total === 1 ? 'user' : 'users'}`, { timeout: USERS_TIMEOUTS.ready });
    await expect(usersPage.rows).toHaveCount(total);
    await expect(usersPage.loadingDatabase).toHaveCount(0, { timeout: USERS_TIMEOUTS.ready });
    const took = Date.now() - started;

    const timing = await page.evaluate(() => {
      const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
      const users = performance.getEntriesByType('resource').filter((r) => r.name.endsWith('/api/users'));
      return { domContentLoaded: nav?.domContentLoadedEventEnd ?? 0, usersApi: users.at(-1)?.duration ?? 0 };
    });
    observe(
      `Users list loaded in ${took} ms (DOMContentLoaded ${Math.round(timing.domContentLoaded)} ms, /api/users ${Math.round(timing.usersApi)} ms).`,
    );
    expect(took, `list loads in < ${USERS_TIMEOUTS.loadBudget} ms`).toBeLessThan(USERS_TIMEOUTS.loadBudget);
  });

  test('TC-USR-168 - Cold start on hosting', async ({ page, usersPage }) => {
    test.setTimeout(240_000);
    // A real cold start needs the app idle for 15+ min; it is simulated by holding the users
    // list (the first admin request after waking) for COLD_START_DELAY_MS.
    await usersPage.openAsAdmin();
    const pageErrors = trackPageErrors(page);
    await page.route('**/api/users', async (route) => {
      if (route.request().method() === 'GET') await new Promise((r) => setTimeout(r, COLD_START_DELAY_MS));
      await route.fallback();
    });

    await page.reload();

    // While the server "wakes": a loading indicator, never a blank page.
    await page.waitForTimeout(5_000);
    const body = (await page.locator('body').innerText()).trim();
    expect(body, 'no blank page while waiting').not.toBe('');
    const loading = page
      .getByText(/loading|waking|starting|please wait/i)
      .or(page.locator('.skeleton, .spinner, [aria-busy="true"], [role="progressbar"]'))
      .filter({ visible: true });
    await expect(loading.first(), 'loading indicator until the server wakes').toBeVisible();

    // Then the list arrives (no timeout)
    await usersPage.waitReady(COLD_START_DELAY_MS + USERS_TIMEOUTS.ready);
    expect(await usersPage.rows.count(), 'list shown after the wait').toBeGreaterThan(0);
    await expect(usersPage.toasts.getByText(/timed? ?out|failed|error/i), 'no timeout error').toHaveCount(0);
    expect(pageErrors, 'no script errors').toEqual([]);
  });

  test('TC-USR-169 - Offline during an action', async ({ page, usersPage, temp }) => {
    const user = await temp.create({ tag: 'offline-action', name: 'PW Auto Offline' });
    await usersPage.openAsAdmin();
    const row = usersPage.row(user.email);
    await expect(row).toBeVisible();

    await page.context().setOffline(true);
    try {
      // 2a. Suspend while offline
      await usersPage.rowAction(user.email, 'toggleStatus').click();
      await expect(usersPage.toasts, 'error shown for Suspend').toContainText(USERS_TEXT.offline, { timeout: USERS_TIMEOUTS.ui });
      await expect(row.getByTestId(USERS_IDS.rowStatus), 'not shown as Suspended (no optimistic update)').toHaveText('Active');

      // 2b. Edit while offline
      await usersPage.openEdit(user.email);
      await usersPage.nameInput.fill('PW Auto Offline Edited');
      await usersPage.saveButton.click();
      await expect(usersPage.toasts, 'error shown for Edit').toContainText(USERS_TEXT.offline, { timeout: USERS_TIMEOUTS.ui });
      await usersPage.cancelButton.click().catch(() => {});
      await expect(row.getByTestId(USERS_IDS.rowName), 'not shown as renamed').toHaveText(user.name);
    } finally {
      await page.context().setOffline(false);
    }
    const saved = await findUser(user.email);
    expect({ status: saved?.status, name: saved?.name }, 'nothing changed on the server').toEqual({ status: 'active', name: user.name });
  });
});
