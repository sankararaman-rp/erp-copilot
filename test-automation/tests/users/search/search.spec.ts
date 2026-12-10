import { test, expect } from '../support/fixtures';
import { trackPageErrors, trackServerErrors } from '../../login/support/network';
import type { UsersPage } from '../support/users.page';
import { countLabel, deleteLeftoverTestUsers, expectedEmails, listUsers } from '../support/users-api';
import { SEED } from '../support/users-config';

/**
 * Types `query` in the search box and checks the list against GET /api/users (name or email
 * contains the trimmed query, case-insensitive). `named` are the seed users the test case
 * names; `literalCount` is the count the test case states for the seed data.
 */
async function searchAndCheck(usersPage: UsersPage, query: string, named: string[] = [], literalCount?: number) {
  await usersPage.searchFor(query);
  await usersPage.expectEmails(await expectedEmails({ search: query }), `results for "${query}"`);
  const names = await usersPage.visibleNames();
  for (const name of named) expect.soft(names, `${name} is listed for "${query}"`).toContain(name);
  if (literalCount !== undefined) {
    expect.soft(await usersPage.countText(), `count for "${query}" (seed data)`).toBe(countLabel(literalCount));
  }
  return names;
}

test.describe('Users - Search', () => {
  test.beforeAll(async () => {
    await deleteLeftoverTestUsers(); // results must match the seed data
  });

  test.beforeEach(async ({ usersPage }) => {
    await usersPage.openAsAdmin();
  });

  test('TC-USR-026 - Search by full name', async ({ usersPage }) => {
    const names = await searchAndCheck(usersPage, 'Priya Sharma', [SEED.priyaSharma], 1);
    expect(names, 'only Priya Sharma listed').toEqual([SEED.priyaSharma]);
  });

  test('TC-USR-027 - Search by partial name', async ({ usersPage }) => {
    await searchAndCheck(usersPage, 'pri', [SEED.priyaSharma]);
  });

  test('TC-USR-028 - Search is case-insensitive', async ({ usersPage }) => {
    const upper = await searchAndCheck(usersPage, 'PRIYA', [SEED.priyaSharma]);
    const lower = await searchAndCheck(usersPage, 'priya', [SEED.priyaSharma]);
    expect(upper.sort(), 'same result for PRIYA and priya').toEqual(lower.sort());
  });

  test('TC-USR-029 - Search by full email', async ({ usersPage }) => {
    const names = await searchAndCheck(usersPage, 'rahul.iyer@icloud.com', [SEED.rahulIyer], 1);
    expect(names, 'only Rahul Iyer listed').toEqual([SEED.rahulIyer]);
  });

  test('TC-USR-030 - Search by email domain', async ({ usersPage }) => {
    await searchAndCheck(usersPage, '@demo.com', [SEED.aishaAdmin, SEED.demoConsultant, SEED.samSuspended], 3);
  });

  test('TC-USR-031 - Search by last name', async ({ usersPage }) => {
    await searchAndCheck(usersPage, 'Iyer', [SEED.rahulIyer]);
  });

  test('TC-USR-032 - Keyword matching several users', async ({ usersPage }) => {
    await searchAndCheck(usersPage, 'admin', [SEED.aishaAdmin, SEED.erpAdmin], 2);
  });

  test('TC-USR-033 - Search by digits in email', async ({ usersPage }) => {
    await searchAndCheck(usersPage, '52', [SEED.rpSankararaman]);
  });

  test('TC-USR-034 - No matching results', async ({ page, usersPage }) => {
    const pageErrors = trackPageErrors(page);

    await usersPage.searchFor('zzzz');

    await expect(usersPage.rows).toHaveCount(0);
    await expect(usersPage.empty, "empty state (e.g. 'No users found')").toBeVisible();
    await expect(usersPage.count).toHaveText('0 users');
    expect(pageErrors, 'no error').toEqual([]);
  });

  test('TC-USR-035 - Leading/trailing spaces trimmed', async ({ usersPage }) => {
    await usersPage.searchFor('  priya  ');

    await usersPage.expectEmails(await expectedEmails({ search: 'priya' }), 'spaces are ignored');
    expect(await usersPage.visibleNames()).toContain(SEED.priyaSharma);
  });

  test('TC-USR-036 - Special / regex characters', async ({ page, usersPage }) => {
    const pageErrors = trackPageErrors(page);
    const serverErrors = trackServerErrors(page);
    const values = ['.*', '%', '_', '\\', '(', '[', '$', '^', '+', '?', '|', "'", '"', '{}', '%00'];
    const total = (await listUsers()).length;

    for (const value of values) {
      await usersPage.searchFor(value);
      // Literal "includes": only names/emails that really contain the characters.
      await usersPage.expectEmails(await expectedEmails({ search: value }), `"${value}" is treated literally`);
    }
    await usersPage.searchFor('.*');
    expect(await usersPage.rows.count(), "'.*' does NOT return every user").toBeLessThan(total);
    expect(pageErrors, 'no crash').toEqual([]);
    expect(serverErrors, 'no server error').toEqual([]);
  });

  test('TC-USR-037 - Search scope is name and email only', async ({ usersPage }) => {
    // 'Suspended' matches the name "Sam Suspended", not the Suspended status of other users.
    const suspended = await searchAndCheck(usersPage, 'Suspended', [SEED.samSuspended]);
    const allSuspended = (await listUsers()).filter((u) => u.status === 'suspended');
    if (allSuspended.length > 1) {
      expect(suspended.length, 'not every suspended user is returned').toBeLessThan(allSuspended.length);
    }

    // 'Google' is a sign-in method, which is not searched.
    await usersPage.searchFor('Google');
    await usersPage.expectEmails(await expectedEmails({ search: 'Google' }));
    expect(await usersPage.visibleNames(), "'Google' does not return Google sign-in users").not.toContain(SEED.priyaSharma);
    expect.soft(await usersPage.countText(), "'Google' returns 0").toBe('0 users');
  });

  test('TC-USR-038 - Clear search restores full list', async ({ usersPage }) => {
    const all = await usersPage.visibleEmails();
    await searchAndCheck(usersPage, 'priya', [SEED.priyaSharma]);

    await usersPage.clearSearch();

    await usersPage.expectEmails(all, 'all users shown again');
  });

  test('TC-USR-039 - Fast typing / debounce', async ({ page, usersPage }) => {
    const apiCalls: string[] = [];
    page.on('request', (r) => {
      if (r.url().includes('/api/users')) apiCalls.push(r.url());
    });

    // 1. Type 'consultant' quickly, then delete characters quickly
    await usersPage.search.click();
    await usersPage.search.pressSequentially('consultant', { delay: 20 });
    for (let i = 0; i < 6; i++) await usersPage.search.press('Backspace', { delay: 10 });

    await expect(usersPage.search, 'search box keeps the typed text').toHaveValue('cons');
    await usersPage.expectEmails(await expectedEmails({ search: 'cons' }), 'results match the final text (no stale results)');
    expect(apiCalls.length, `no API call per keystroke (${apiCalls.length} calls)`).toBeLessThanOrEqual(1);
  });

  test('TC-USR-040 - Very long search input', async ({ page, usersPage }) => {
    const serverErrors = trackServerErrors(page);
    const long = 'abcdefghij'.repeat(50);

    await usersPage.search.fill(long);

    await expect(usersPage.rows, 'no results').toHaveCount(0);
    await expect(usersPage.count).toHaveText('0 users');
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, 'no layout break').toBeLessThanOrEqual(1);
    await expect(usersPage.addButton, 'toolbar still usable').toBeInViewport();
    expect(serverErrors, 'no server error').toEqual([]);
  });

  test('TC-USR-041 - XSS payload in search', async ({ page, usersPage }) => {
    const dialogs: string[] = [];
    page.on('dialog', async (d) => {
      dialogs.push(d.message());
      await d.dismiss();
    });
    const payload = '<script>alert(1)</script>';

    await usersPage.searchFor(payload);
    await usersPage.searchFor('<img src=x onerror=alert(2)>');
    await usersPage.searchFor(payload);

    await expect(usersPage.search, 'text treated literally').toHaveValue(payload);
    await expect(usersPage.rows, '0 results').toHaveCount(0);
    await expect(usersPage.count).toHaveText('0 users');
    await page.waitForTimeout(1_000);
    expect(dialogs, 'no alert / script execution').toEqual([]);
    expect(await page.locator('img[src="x"]').count(), 'no HTML injected').toBe(0);
  });
});
