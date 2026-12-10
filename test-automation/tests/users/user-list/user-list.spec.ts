import type { Locator, Page, Route } from '@playwright/test';
import { test, expect, observe, openAppAs } from '../support/fixtures';
import { ADMIN } from '../../login/support/test-data';
import { trackPageErrors } from '../../login/support/network';
import { apiLogin } from '../../dashboard/support/admin-api';
import { deleteLeftoverTestUsers, listUsers, type AdminUser } from '../support/users-api';
import { SEED, USERS_IDS, USERS_TEXT, USERS_TIMEOUTS } from '../support/users-config';

/** Hue (0-360) and saturation (0-1) of an element's background colour. */
const backgroundHsl = (locator: Locator) =>
  locator.evaluate((el) => {
    const [r, g, b] = (getComputedStyle(el).backgroundColor.match(/[\d.]+/g) ?? ['0', '0', '0']).map(Number).map((v) => v / 255);
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const d = max - min;
    let h = 0;
    if (d) h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    const l = (max + min) / 2;
    return {
      css: getComputedStyle(el).backgroundColor,
      hue: (h * 60 + 360) % 360,
      saturation: d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1)),
    };
  });

/** Serves GET /api/users to this page with `extra` users added to the real list. */
async function addFakeUsers(page: Page, extra: (real: AdminUser[]) => AdminUser[]): Promise<void> {
  await page.route('**/api/users', async (route: Route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    const response = await route.fetch();
    const body = await response.json();
    await route.fulfill({ response, json: { ...body, users: [...body.users, ...extra(body.users)] } });
  });
}

const fakeUser = (i: number, fields: Partial<AdminUser> = {}): AdminUser => ({
  id: `pw-fake-${i}`,
  name: `PW Fake User ${i}`,
  email: `pw.fake.${i}@example.com`,
  role: 'user',
  status: 'active',
  provider: 'email',
  lastLogin: null,
  ...fields,
});

test.describe('Users - User List', () => {
  test.beforeAll(async () => {
    await deleteLeftoverTestUsers(); // lists must match the seed data
  });

  test('TC-USR-011 - All users listed with correct count', async ({ usersPage }) => {
    await usersPage.openAsAdmin();
    const db = (await listUsers()).map((u) => u.email.toLowerCase()).sort();

    const shown = await usersPage.visibleEmails();

    expect(new Set(shown).size, 'every user shown once (no duplicate rows)').toBe(shown.length);
    expect([...shown].sort(), 'every user in the DB is shown').toEqual(db);
    expect(await usersPage.countNumber(), 'count label equals the number of rows').toBe(shown.length);
  });

  test('TC-USR-012 - Table columns and headers', async ({ usersPage }) => {
    await usersPage.openAsAdmin();

    const headers = await usersPage.table.locator('thead th').evaluateAll((ths) => ths.map((th) => (th.textContent ?? '').trim()));

    expect(headers).toEqual(['User', 'Role', 'Sign-in', 'Status', 'Last sign-in', 'Chats', 'Actions']);
    const first = usersPage.rows.first();
    await expect(first.getByTestId(USERS_IDS.rowName), 'User column shows the name').not.toBeEmpty();
    await expect(first.getByTestId(USERS_IDS.rowEmail), 'User column shows the email').toContainText('@');
  });

  test('TC-USR-013 - Role badge display', async ({ usersPage }) => {
    await usersPage.openAsAdmin();
    const db = new Map((await listUsers()).map((u) => [u.email.toLowerCase(), u.role]));

    for (const row of await usersPage.readRows()) {
      expect(row.role, `${row.email}: role badge matches DB`).toBe(db.get(row.email.toLowerCase()) === 'admin' ? 'Admin' : 'User');
    }
    const adminBadge = usersPage.row(ADMIN.email).getByTestId(USERS_IDS.rowRole);
    const userBadge = usersPage.rows.filter({ has: usersPage.page.getByTestId(USERS_IDS.rowRole).getByText('User', { exact: true }) }).first().getByTestId(USERS_IDS.rowRole);
    const admin = await backgroundHsl(adminBadge);
    const user = await backgroundHsl(userBadge);
    expect.soft(admin.hue, `Admin badge is amber (${admin.css})`).toBeGreaterThanOrEqual(25);
    expect.soft(admin.hue, `Admin badge is amber (${admin.css})`).toBeLessThanOrEqual(55);
    expect.soft(admin.saturation, `Admin badge is coloured (${admin.css})`).toBeGreaterThan(0.3);
    expect.soft(user.saturation, `User badge is grey (${user.css})`).toBeLessThan(0.25);
  });

  test('TC-USR-014 - Status badge display', async ({ usersPage }) => {
    await usersPage.openAsAdmin();
    const db = new Map((await listUsers()).map((u) => [u.email.toLowerCase(), u.status]));

    const rows = await usersPage.readRows();
    for (const row of rows) {
      const status = db.get(row.email.toLowerCase()) ?? '';
      expect(row.status, `${row.email}: status badge matches DB`).toBe(status.charAt(0).toUpperCase() + status.slice(1));
    }
    const badge = (status: 'Active' | 'Suspended') =>
      usersPage.rows.getByTestId(USERS_IDS.rowStatus).getByText(status, { exact: true }).first();
    test.skip(!rows.some((r) => r.status === 'Suspended'), 'no suspended user in the list to compare');
    const active = await backgroundHsl(badge('Active'));
    const suspended = await backgroundHsl(badge('Suspended'));
    expect(suspended.css, 'Active and Suspended badges are visually distinct').not.toBe(active.css);
    const isRed = suspended.hue <= 15 || suspended.hue >= 340;
    expect.soft(isRed && suspended.saturation > 0.3, `Suspended badge is red (${suspended.css}, hue ${Math.round(suspended.hue)})`).toBe(true);
  });

  test('TC-USR-015 - Sign-in method column', async ({ usersPage }) => {
    await usersPage.openAsAdmin();
    const db = new Map((await listUsers()).map((u) => [u.email.toLowerCase(), u.provider]));
    const rows = await usersPage.readRows();

    for (const row of rows) {
      const provider = db.get(row.email.toLowerCase()) ?? '';
      expect(row.provider, `${row.email}: provider used`).toBe(provider.charAt(0).toUpperCase() + provider.slice(1));
    }
    const byName = (name: string) => rows.find((r) => r.name === name)?.provider;
    expect.soft(byName(SEED.rahulIyer), 'Rahul Iyer = Apple').toBe('Apple');
    expect.soft(byName(SEED.priyaSharma), 'Priya Sharma = Google').toBe('Google');
    for (const r of rows.filter((r) => ![SEED.rahulIyer, SEED.priyaSharma].includes(r.name))) {
      expect.soft(r.provider, `${r.name} = Email`).toBe('Email');
    }
  });

  test.describe('in IST', () => {
    test.use({ timezoneId: 'Asia/Kolkata', locale: 'en-IN' });

    test('TC-USR-016 - Last sign-in relative time format', async ({ page, usersPage }) => {
      await usersPage.openAsAdmin();
      const db = new Map((await listUsers()).map((u) => [u.email.toLowerCase(), u.lastLogin ?? null]));
      const rows = await usersPage.readRows();

      for (const row of rows) {
        const ts = db.get(row.email.toLowerCase()) ?? null;
        // Expected text, worked out in the browser (IST, en-IN) at the same moment.
        const expected = await page.evaluate((t) => {
          if (!t) return 'Never';
          const d = Date.now() - t;
          const DAY = 864e5;
          if (d < 6e4) return 'Just now';
          if (d < 36e5) return Math.floor(d / 6e4) + ' min ago';
          if (d < DAY) return Math.floor(d / 36e5) + ' h ago';
          if (d < 7 * DAY) return Math.floor(d / DAY) + ' d ago';
          return new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
        }, ts);
        expect(row.lastSignIn, `${row.email}: format`).toMatch(USERS_TEXT.lastSignIn);
        expect(row.lastSignIn, `${row.email}: matches DB timestamp ${ts ? new Date(ts).toISOString() : 'none'}`).toBe(expected);
      }
    });
  });

  test('TC-USR-017 - Last sign-in updates after user logs in', async ({ usersPage, temp }) => {
    const user = await temp.create({ tag: 'last-signin' });
    await usersPage.openAsAdmin();
    await expect(usersPage.row(user.email), 'new user starts as Never').toContainText('Never');

    // 1. Another browser logs in as the test user
    const res = await apiLogin(user);
    expect(res.status(), 'test user signs in').toBe(200);
    // 2. Refresh Users page
    await usersPage.reload();

    const row = (await usersPage.readRows()).find((r) => r.email.toLowerCase() === user.email);
    expect(row?.lastSignIn, 'Last sign-in shows just now / 1 min ago').toMatch(/^(Just now|1 min ago)$/);
  });

  test('TC-USR-018 - Chats count accuracy', async ({ browser, usersPage, temp }) => {
    test.setTimeout(240_000);
    const user = await temp.create({ tag: 'chats-count' });
    await usersPage.openAsAdmin();
    // 1. Note the user's Chats count
    const before = Number((await usersPage.readRows()).find((r) => r.email.toLowerCase() === user.email)?.chats);

    // 2. Log in as that user and start a new chat
    const { page: userPage } = await openAppAs(browser, user);
    try {
      const replies = userPage.getByTestId(USERS_IDS.assistantMessage);
      // The user's browser reports its chat count to the server shortly after the chat is saved.
      const reported = userPage.waitForResponse(
        (r) =>
          r.url().includes('/api/auth/me/chat-count') &&
          r.request().method() === 'PUT' &&
          Number((r.request().postDataJSON() as { count?: number } | null)?.count) > before,
        { timeout: USERS_TIMEOUTS.ready },
      );
      await userPage.getByTestId(USERS_IDS.composer).fill('Hello, how many companies are there?');
      await userPage.getByTestId(USERS_IDS.send).click();
      await expect(replies, 'chat answered').toHaveCount(1, { timeout: USERS_TIMEOUTS.ready });
      await expect(userPage.getByTestId(USERS_IDS.stop)).toHaveCount(0, { timeout: USERS_TIMEOUTS.ready });
      expect((await reported).status(), 'chat count sent to the server').toBeLessThan(300);
    } finally {
      await userPage.context().close();
    }

    // 3. Refresh Users page
    await usersPage.reload();
    const after = Number((await usersPage.readRows()).find((r) => r.email.toLowerCase() === user.email)?.chats);
    expect(after, `Chats count increments by 1 (${before} -> ${after})`).toBe(before + 1);
  });

  test('TC-USR-019 - Row actions depend on user state', async ({ usersPage, temp }) => {
    const suspended = await temp.create({ tag: 'actions-suspended', status: 'suspended' });
    const active = await temp.create({ tag: 'actions-active' });
    await usersPage.openAsAdmin();
    const rows = await usersPage.readRows();
    const row = (email: string) => rows.find((r) => r.email.toLowerCase() === email.toLowerCase())!;

    expect(row(active.email).actions, 'active Email user').toEqual(['Edit', 'Suspend', 'Reset password', 'Delete']);
    expect(row(suspended.email).actions, 'suspended Email user').toEqual(['Edit', 'Activate', 'Reset password', 'Delete']);
    for (const r of rows.filter((r) => r.provider === 'Google' || r.provider === 'Apple')) {
      expect(r.actions, `${r.name} (${r.provider}) has no Reset password`).not.toContain('Reset password');
    }
    const self = row(ADMIN.email);
    expect(self.disabled, 'logged-in admin: Suspend disabled').toContain('Suspend');
    expect(self.disabled, 'logged-in admin: Delete disabled').toContain('Delete');
    expect(row(active.email).disabled, 'other users: no disabled actions').toEqual([]);
  });

  test('TC-USR-020 - Default sort order is stable', async ({ usersPage }) => {
    await usersPage.openAsAdmin();
    const first = await usersPage.visibleEmails();

    for (let i = 1; i <= 3; i++) {
      await usersPage.reload();
      expect(await usersPage.visibleEmails(), `order after refresh ${i}`).toEqual(first);
    }

    // Follows a defined rule: created date (either direction) or name.
    const users = await listUsers();
    const created = first.map((e) => users.find((u) => u.email.toLowerCase() === e)?.createdAt);
    const names = (await usersPage.visibleNames()).map((n) => n.toLowerCase());
    const ascending = <T>(values: T[]) => values.every((v, i) => i === 0 || values[i - 1] <= v);
    const hasDates = created.every((c): c is number => typeof c === 'number');
    let rule = '';
    if (hasDates && ascending(created)) rule = 'created date (oldest first)';
    else if (hasDates && ascending([...created].reverse())) rule = 'created date (newest first)';
    else if (ascending(names)) rule = 'name A-Z';
    if (rule) observe(`Default order: ${rule}.`);
    expect(rule, 'order follows a defined rule (created date or name)').not.toBe('');
  });

  test('TC-USR-021 - Long name / email display', async ({ page, usersPage }) => {
    const longName = 'Pw Longname ' + 'Abcdefghij'.repeat(7).slice(0, 68); // 80 characters
    const longEmail = `pw.long.${'x'.repeat(40)}@example-domain.com`.slice(0, 60);
    await addFakeUsers(page, () => [fakeUser(1, { name: longName, email: longEmail })]);
    await usersPage.openAsAdmin();

    const row = usersPage.row(longEmail);
    await expect(row, 'long user is listed').toBeVisible();

    const layout = await page.evaluate(() => ({
      pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    }));
    expect(layout.pageOverflow, 'page does not scroll sideways (layout not broken)').toBeLessThanOrEqual(1);
    const nameCell = row.getByTestId(USERS_IDS.rowName);
    const cell = await nameCell.evaluate((el) => {
      const s = getComputedStyle(el.closest('td')!);
      return { wraps: s.whiteSpace !== 'nowrap', ellipsis: s.textOverflow === 'ellipsis' || getComputedStyle(el).textOverflow === 'ellipsis' };
    });
    expect(cell.wraps || cell.ellipsis, 'text wraps or truncates with ellipsis').toBe(true);
    const actions = row.getByTestId(USERS_IDS.edit);
    await actions.scrollIntoViewIfNeeded();
    await expect(actions, 'row actions stay reachable').toBeInViewport();

    // Full value visible on hover (title) or in Edit
    const title = await nameCell.getAttribute('title');
    if (title !== longName) {
      await usersPage.openEdit(longEmail);
      await expect(usersPage.nameInput, 'full name visible in Edit').toHaveValue(longName);
      await usersPage.cancelButton.click();
    }
  });

  test('TC-USR-022 - Unicode characters in names', async ({ usersPage, temp }) => {
    const names = ['José Müller-Ñúñez', 'प्रिया शर्मा', 'தமிழ் செல்வன்', 'Zoë Ångström'];
    const created = [];
    for (const [i, name] of names.entries()) created.push(await temp.create({ tag: `unicode${i}`, name }));
    await usersPage.openAsAdmin();

    for (const user of created) {
      const shown = usersPage.row(user.email).getByTestId(USERS_IDS.rowName);
      await expect(shown, `${user.name} renders correctly`).toHaveText(user.name);
      await expect(shown, 'no ??? or replacement characters').not.toHaveText(/\?{2,}|�/);
    }
  });

  test('TC-USR-023 - Large list handling (100+ users)', async ({ page, usersPage }) => {
    const realCount = (await listUsers()).length;
    await addFakeUsers(page, () => Array.from({ length: 150 }, (_, i) => fakeUser(i + 1)));
    await usersPage.openAsAdmin();
    await expect(usersPage.count).toHaveText(`${realCount + 150} users`, { timeout: USERS_TIMEOUTS.ready });

    // Timed: a full load of the Users page with the large list (the server is warm now). Navigating
    // from another admin page is not timed: gotoAdminPage() first waits out the app's 5 s reload window.
    const started = Date.now();
    await page.reload();
    await expect(usersPage.count).toHaveText(`${realCount + 150} users`, { timeout: USERS_TIMEOUTS.ready });
    await expect(usersPage.rows.first()).toBeVisible();
    const took = Date.now() - started;

    const last = usersPage.rows.last();
    await last.scrollIntoViewIfNeeded();
    await expect(last, 'scrolls to the last user').toBeInViewport();
    const rendered = await usersPage.rows.count();
    if (rendered < realCount + 150) observe(`List is paginated: ${rendered} rows on the first page.`);
    observe(`Users page with ${realCount + 150} users usable after ${took} ms.`);
    expect(took, `page usable within ${USERS_TIMEOUTS.loadBudget} ms`).toBeLessThanOrEqual(USERS_TIMEOUTS.loadBudget);
  });

  test('TC-USR-024 - Loading state', async ({ page, usersPage }) => {
    await usersPage.openAsAdmin();
    // Record everything shown while the users list is still loading.
    await page.addInitScript((ids) => {
      const w = window as unknown as { __pwSeen: { counts: string[]; empty: boolean; loader: boolean } };
      w.__pwSeen = { counts: [], empty: false, loader: false };
      new MutationObserver(() => {
        const count = document.querySelector(`[data-testid="${ids.count}"]`)?.textContent?.trim();
        if (count && !w.__pwSeen.counts.includes(count)) w.__pwSeen.counts.push(count);
        if (document.querySelector(`[data-testid="${ids.empty}"]`)) w.__pwSeen.empty = true;
        if (
          document.querySelector('.skeleton, .spinner, [aria-busy="true"], [role="progressbar"]') ||
          /loading/i.test(document.body?.innerText ?? '')
        )
          w.__pwSeen.loader = true;
      }).observe(document, { childList: true, subtree: true, characterData: true });
    }, { count: USERS_IDS.count, empty: USERS_IDS.empty });
    // Slow 3G-like delay on the users list.
    await page.route('**/api/users', async (route) => {
      if (route.request().method() === 'GET') await new Promise((r) => setTimeout(r, 4_000));
      await route.fallback();
    });

    await usersPage.reload();

    const seen = await page.evaluate(() => (window as unknown as { __pwSeen: { counts: string[]; empty: boolean; loader: boolean } }).__pwSeen);
    expect(seen.loader, 'a loader / skeleton is shown while loading').toBe(true);
    expect(seen.counts, "no '0 users' flash before data arrives").not.toContain('0 users');
    expect(seen.empty, 'no empty-table message flash before data arrives').toBe(false);
    expect(await usersPage.rows.count(), 'data arrives').toBeGreaterThan(0);
  });

  test('TC-USR-025 - Users API failure', async ({ page, usersPage }) => {
    await usersPage.openAsAdmin();
    const pageErrors = trackPageErrors(page);
    await page.route('**/api/users', (route) =>
      route.request().method() === 'GET' ? route.abort('failed') : route.fallback(),
    );

    await page.reload();

    const error = usersPage.toasts
      .getByText(/couldn.t|could not|failed|error|try again|unavailable/i)
      .or(page.getByTestId(USERS_IDS.usersLoadError))
      .or(page.getByTestId(USERS_IDS.loadError))
      .first();
    await expect(error, 'friendly error is shown').toBeVisible({ timeout: USERS_TIMEOUTS.ready });
    const retry = page.getByTestId(USERS_IDS.usersRetry).or(page.getByRole('button', { name: /retry|try again|reload/i })).first();
    await expect(retry, 'retry option is offered').toBeVisible();
    await expect(page.locator('body'), 'no blank page').not.toHaveText(/^\s*$/);

    // Retry works once the API is back.
    await page.unroute('**/api/users');
    await retry.click();
    await expect(usersPage.rows.first(), 'list loads after Retry').toBeVisible({ timeout: USERS_TIMEOUTS.ready });
    await expect(page.getByTestId(USERS_IDS.usersLoadError), 'error banner gone').toHaveCount(0);
    expect(pageErrors, 'no uncaught console errors').toEqual([]);
  });
});
