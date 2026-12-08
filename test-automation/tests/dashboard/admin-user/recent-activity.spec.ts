import type { Browser, Page } from '@playwright/test';
import { test, expect, newCleanPage, observe } from '../support/fixtures';
import { DashboardPage } from '../../login/support/dashboard.page';
import { LoginPage } from '../../login/support/login.page';
import { ADMIN, USER, type Credentials } from '../../login/support/test-data';
import { auditAddedSince, auditMark, createTestUser, deleteTestUser, getAudit, signIn, suspendUser } from '../support/admin-api';
import type { ActivityEntry } from '../support/admin-dashboard.page';
import { agoLabelMatches, expectedAgoLabel } from '../support/erp-data';
import { auditEntry, mockAudit } from '../support/mocks';
import { DASH_TEXT, RECENT_ACTIVITY_LIMIT } from '../support/dashboard-config';

const lower = (email: string) => email.toLowerCase();
const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Same entry with the email lower-cased, for comparisons. */
const norm = (entry: ActivityEntry | undefined) => entry && { ...entry, actor: lower(entry.actor) };

/** Signs in through the login form in a separate browser session; returns that page. */
async function signInElsewhere(browser: Browser, user: Credentials): Promise<Page> {
  const page = await newCleanPage(browser);
  const loginPage = new LoginPage(page);
  await loginPage.goto();
  await loginPage.loginAs(user);
  return page;
}

/** "Dec 8, 2:49 PM" (Audit log page) -> epoch ms, in this machine's time zone. */
function parseAuditTime(text: string): number {
  const now = new Date();
  const withYear = (year: number) => Date.parse(text.replace(/^([A-Za-z]{3,9}\.? \d{1,2}),?/, `$1, ${year}`));
  let parsed = withYear(now.getFullYear());
  if (parsed > now.getTime() + DAY) parsed = withYear(now.getFullYear() - 1);
  expect(Number.isNaN(parsed), `Audit log time "${text}" can be read`).toBe(false);
  return parsed;
}

test.describe('Admin Dashboard - Recent Activity Log', () => {
  test('TC-020 - Email sign-in creates a login entry', async ({ loginPage, adminDashboard }) => {
    await loginPage.goto();
    await loginPage.loginAs(ADMIN);
    await adminDashboard.waitReady();

    const [top] = await adminDashboard.recentEntries();

    expect(norm(top), 'top entry').toEqual({
      action: 'login',
      detail: 'Signed in with Email',
      actor: lower(ADMIN.email),
      ago: 'Just now',
    });
  });

  test('TC-021 - Sign-out creates a logout entry', async ({ loginPage, adminDashboard }) => {
    await adminDashboard.openAsAdmin();

    await adminDashboard.logoutButton.click();
    await expect(loginPage.email).toBeVisible({ timeout: 60_000 });
    await loginPage.loginAs(ADMIN);
    await adminDashboard.waitReady();

    const [first, second] = (await adminDashboard.recentEntries()).map(norm);
    expect(first, 'newest: the new sign-in').toMatchObject({ action: 'login', actor: lower(ADMIN.email), ago: 'Just now' });
    expect(second, 'then: the sign-out').toMatchObject({ action: 'logout', detail: 'Signed out', actor: lower(ADMIN.email) });
  });

  test("TC-022 - Another user's sign-in appears in the admin log", async ({ browser, adminDashboard }) => {
    await adminDashboard.openAsAdmin();

    const other = await signInElsewhere(browser, USER);
    await other.context().close();
    await adminDashboard.reload();

    const [top] = await adminDashboard.recentEntries();
    expect(norm(top), 'top entry is the regular user signing in').toMatchObject({
      action: 'login',
      actor: lower(USER.email),
      ago: 'Just now',
    });
  });

  test('TC-027 - Entries are sorted newest first', async ({ browser, adminDashboard }) => {
    test.setTimeout(300_000);
    const blocked = await createTestUser('order');
    try {
      await suspendUser(blocked.id);
      await adminDashboard.openAsAdmin();

      // login -> logout -> login (regular user), then a blocked login.
      const other = await signInElsewhere(browser, USER);
      await new DashboardPage(other).logout();
      await new LoginPage(other).loginAs(USER);
      await other.context().close();
      const blockedPage = await newCleanPage(browser);
      const blockedLogin = new LoginPage(blockedPage);
      await blockedLogin.goto();
      await blockedLogin.attemptLogin(blocked.email, blocked.password);
      await blockedPage.context().close();

      await adminDashboard.reload();
      const top4 = (await adminDashboard.recentEntries()).slice(0, 4).map((e) => `${e.action} ${lower(e.actor)}`);
      expect(top4, 'most recent event first').toEqual([
        `login_blocked ${lower(blocked.email)}`,
        `login ${lower(USER.email)}`,
        `logout ${lower(USER.email)}`,
        `login ${lower(USER.email)}`,
      ]);
      const times = (await getAudit()).map((a) => a.ts);
      const outOfOrder = times.findIndex((t, i) => i > 0 && t > times[i - 1]);
      expect(outOfOrder, 'times get older down the list (index of first out-of-order entry)').toBe(-1);
    } finally {
      await deleteTestUser(blocked);
    }
  });

  test.describe('in the India time zone (IST)', () => {
    test.use({ timezoneId: 'Asia/Kolkata' });

    test('TC-028 - Relative timestamps are accurate at boundaries', async ({ page, adminDashboard }) => {
      const AGES: [string, number][] = [
        ['under 1 min', 20 * SECOND],
        ['about 1 min', 61 * SECOND],
        ['59 min', 59 * MINUTE + 5 * SECOND],
        ['about 1 h', 61 * MINUTE],
        ['23 h', 23 * HOUR + 5 * MINUTE],
        ['over 24 h', 25 * HOUR],
        ['over 7 days', 8 * DAY],
      ];
      await mockAudit(page, () =>
        AGES.map(([label, ageMs], i) => auditEntry({ ageMs, actor: `pw.age${i}@example.com`, detail: `Event ${label} old` })),
      );

      const opened = Date.now();
      await adminDashboard.openAsAdmin();
      const entries = await adminDashboard.recentEntries();
      const elapsed = Date.now() - opened; // a label may tick over while the page loads

      for (const [i, [label, ageMs]] of AGES.entries()) {
        const entry = entries.find((e) => e.actor === `pw.age${i}@example.com`);
        expect(entry, `entry ${label} old is shown`).toBeDefined();
        const ok = expectedAgoLabel(ageMs).test(entry!.ago) || expectedAgoLabel(ageMs + elapsed).test(entry!.ago);
        expect(ok, `event ${label} old reads "${entry!.ago}" (expected ${expectedAgoLabel(ageMs)})`).toBe(true);
        expect(entry!.ago, 'no negative or broken value').not.toMatch(/-|NaN|undefined|Invalid/);
      }
    });
  });

  test('TC-029 - Timestamps refresh over time', async ({ page, loginPage, adminDashboard }) => {
    await page.clock.install();
    await loginPage.goto();
    await loginPage.loginAs(ADMIN);
    await adminDashboard.waitReady();
    expect(norm((await adminDashboard.recentEntries())[0]), 'sign-in shows Just now').toMatchObject({
      action: 'login',
      actor: lower(ADMIN.email),
      ago: 'Just now',
    });

    await page.clock.fastForward('03:00'); // wait 3 minutes
    await adminDashboard.revisit();
    const [top] = await adminDashboard.recentEntries();
    expect(norm(top), 'same entry is still on top').toMatchObject({ action: 'login', actor: lower(ADMIN.email) });
    expect(top.ago, 'entry now shows about 3 min ago').toMatch(/^3 min ago$/);

    // New events appear after a refresh.
    await signIn(USER);
    await adminDashboard.revisit();
    // The list re-renders just after the audit log arrives, so poll until it shows the new event.
    await expect
      .poll(
        async () => {
          const [first] = await adminDashboard.recentEntries();
          return first && `${first.action} ${lower(first.actor)}`;
        },
        { message: 'new event is at the top', timeout: 15_000 },
      )
      .toBe(`login ${lower(USER.email)}`);
  });

  test('TC-030 - Activity list limit and overflow', async ({ page, adminDashboard }) => {
    const FLOOD = 25;
    await mockAudit(page, (real) => [
      ...Array.from({ length: FLOOD }, (_, i) => auditEntry({ ageMs: i * SECOND, actor: `pw.flood${i}@example.com` })),
      ...real,
    ]);
    await adminDashboard.openAsAdmin();

    const entries = await adminDashboard.recentEntries();
    expect(entries.length, `panel shows the latest ${RECENT_ACTIVITY_LIMIT} entries`).toBe(RECENT_ACTIVITY_LIMIT);
    expect(entries.map((e) => e.actor), 'they are the newest ones').toEqual(
      Array.from({ length: RECENT_ACTIVITY_LIMIT }, (_, i) => `pw.flood${i}@example.com`),
    );
    const viewAll = page.locator('section:has([data-testid="adm-recent-audit"]) a[href="#admin-audit"]');
    if ((await viewAll.count()) === 0) observe('No "View all" link to the Audit log in the Recent activity panel.');
  });

  test('TC-031 - Recent activity matches the Audit log page', async ({ adminDashboard, adminPages }) => {
    await adminDashboard.openAsAdmin();
    const from = Date.now();
    const entries = (await adminDashboard.recentEntries()).slice(0, 5);
    const api = (await getAudit()).slice(0, 5);
    const to = Date.now();

    const rows = await adminPages.auditRows(5);

    expect(entries.length, 'dashboard shows entries').toBeGreaterThan(0);
    for (const [i, entry] of entries.entries()) {
      const row = rows[i];
      expect(
        { action: row?.Action, actor: lower(row?.Actor ?? ''), detail: row?.Detail },
        `entry ${i + 1} is in the Audit log`,
      ).toEqual({ action: entry.action, actor: lower(entry.actor), detail: entry.detail });
      expect(Math.abs(parseAuditTime(row.Time) - api[i].ts), `entry ${i + 1}: Audit log time "${row.Time}"`).toBeLessThan(MINUTE);
      expect(agoLabelMatches(entry.ago, api[i].ts, from, to), `entry ${i + 1}: dashboard time "${entry.ago}"`).toBe(true);
    }
  });

  test('TC-032 - Empty state when there is no activity', async ({ page, adminDashboard }) => {
    await mockAudit(page, () => []);
    await adminDashboard.openAsAdmin();

    expect(await adminDashboard.recentEntries()).toEqual([]);
    await expect(adminDashboard.recentActivity, '"No recent activity" message').toContainText(DASH_TEXT.emptyActivity);
  });

  test('TC-035 - Entries of a deleted user still display', async ({ adminDashboard }) => {
    const user = await createTestUser('deleted');
    try {
      await adminDashboard.openAsAdmin();
      await signIn(user); // earlier login event
      await deleteTestUser(user);

      await adminDashboard.reload();
      const entries = (await adminDashboard.recentEntries()).map(norm);
      expect(
        entries.some((e) => e?.actor === lower(user.email) && e?.action === 'login'),
        "the deleted user's login still shows their email",
      ).toBe(true);
      for (const e of entries) expect(e?.action && e?.actor, `no blank row (${JSON.stringify(e)})`).toBeTruthy();
    } finally {
      await deleteTestUser(user); // no-op if already deleted
    }
  });

  test('TC-037 - Same user signed in from two browsers', async ({ browser, adminDashboard }) => {
    await adminDashboard.openAsAdmin();
    const mark = await auditMark();

    // Two independent browser sessions (separate cookies / storage), like Chrome and Edge.
    for (let i = 0; i < 2; i++) await (await signInElsewhere(browser, USER)).context().close();

    await adminDashboard.reload();
    const logins = (await auditAddedSince(mark, USER.email)).filter((a) => a.action === 'login');
    expect(logins.length, 'two separate login entries').toBe(2);
    const top2 = (await adminDashboard.recentEntries()).slice(0, 2).map((e) => `${e.action} ${lower(e.actor)}`);
    expect(top2).toEqual([`login ${lower(USER.email)}`, `login ${lower(USER.email)}`]);
  });
});
