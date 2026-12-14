import { test, expect, observe } from '../../admin-common/support/fixtures';
import { adminSession, apiLogin } from '../../dashboard/support/admin-api';
import { seedSession } from '../../dashboard/support/admin-dashboard.page';
import { ADMIN } from '../../login/support/test-data';
import { getAudit } from '../../admin-common/support/panels-api';
import { PANEL_PATHS, PANEL_TEXT, PANEL_TIMEOUTS, PANELS, eventsLabel } from '../../admin-common/support/panels-config';
import { AuditLogPage } from '../../admin-common/support/panels.page';
import { contrastRatio, pageOverflowX } from '../../agents/support/ui-checks';
import {
  TABLE_ROW_CAP,
  TIME_FORMAT,
  appTime,
  fakeEvent,
  mockAudit,
  normSpaces,
  reportAgentDeleted,
  timeShape,
} from '../support/audit-helpers';

/**
 * Audit log > Event list (TC-AUD-001 - 015).
 * The server list (GET /api/admin/audit) stands in for the MongoDB audit collection.
 * UI states the live log can't be put into (empty, an old year) are shown with a mocked list.
 */

const AUDIT = PANELS[1];

test.describe('Audit log - Event list', () => {
  test('TC-AUD-001 - Open Audit log from the sidebar', async ({ auditLog }) => {
    await auditLog.openAsAdmin(PANEL_PATHS.dashboard);
    await auditLog.navItem(AUDIT).click();
    await auditLog.expectPanel(AUDIT);
    await auditLog.waitReady();

    await expect(auditLog.search, "'Search actor or detail' box").toHaveAttribute('placeholder', 'Search actor or detail');
    await expect(auditLog.actionFilter, "'All actions' dropdown").toHaveValue('all');
    await expect(auditLog.actionFilter.locator('option:checked')).toHaveText('All actions');
    await expect(auditLog.count, "'N events' label").toHaveText(/^\d[\d,]* events?$/);
    await expect(auditLog.exportButton, "'Export CSV' button").toHaveText(/Export CSV/);
    const headers = (await auditLog.table.locator('thead th').allInnerTexts()).map((h) => h.trim());
    expect(headers, 'table columns').toEqual(['Time', 'Actor', 'Action', 'Detail']);
  });

  test('TC-AUD-002 - Newest events first', async ({ auditLog }) => {
    // The latest action: a fresh sign-in.
    expect((await apiLogin(ADMIN)).status()).toBe(200);
    await auditLog.open();

    const events = await getAudit();
    for (let i = 1; i < events.length; i++) {
      expect.soft(events[i - 1].ts, `event ${i} is not newer than event ${i - 1}`).toBeGreaterThanOrEqual(events[i].ts);
    }
    const rows = await auditLog.readRows();
    const newest = events[0];
    expect(rows[0], 'the latest action is the first row').toMatchObject({ actor: newest.actor, action: newest.action, detail: newest.detail });
    expect(Date.now() - newest.ts, 'newest event is the sign-in just made').toBeLessThan(5 * 60_000);
  });

  test('TC-AUD-003 - Event count label matches the rows', async ({ auditLog }) => {
    await auditLog.open();
    const n = await auditLog.countShown();
    const rows = await auditLog.rows.count();
    test.info().annotations.push({ type: 'counts', description: `label ${n} events, ${rows} table rows` });
    expect(rows, `row count equals 'N events' (${n}); the table draws at most ${TABLE_ROW_CAP} rows`).toBe(n);
  });

  test('TC-AUD-004 - Is 500 a display limit?', async ({ auditLog }) => {
    await auditLog.open();
    const before = await auditLog.countShown();
    const serverBefore = (await getAudit()).length;

    // 1. New action (sign in again)
    expect((await apiLogin(ADMIN)).status()).toBe(200);
    // 2. Reopen Audit log
    await auditLog.reload();
    await auditLog.waitReady();
    const after = await auditLog.countShown();
    const serverAfter = (await getAudit()).length;
    test.info().annotations.push({ type: 'counts', description: `UI ${before} -> ${after}, server ${serverBefore} -> ${serverAfter}` });
    observe('The server list (GET /api/admin/audit) stands in for the MongoDB audit count.');

    if (after === before + 1) return; // every event kept
    // Count stayed: the oldest event was dropped. The UI must then say it shows only the latest N of a total.
    expect(after, 'count stays at the limit').toBe(before);
    await expect(
      auditLog.layout.getByText(new RegExp(`latest ${after}|${after} of \\d+|showing (the )?(latest|last|most recent)`, 'i')),
      'UI says it shows only the latest events of the total (documented retention)',
    ).toBeVisible();
  });

  test('TC-AUD-005 - Event count matches the database', async ({ auditLog }) => {
    await auditLog.open();
    const shown = await auditLog.countShown();
    const total = (await getAudit()).length;
    observe('MongoDB is not reachable from the tests; the server list (GET /api/admin/audit) stands in for the audit collection.');
    if (shown !== total) {
      await expect(auditLog.layout.getByText(/latest|of \d+|subset|showing/i), 'UI says it shows a subset').toBeVisible();
    } else expect(shown, "'N events' equals the stored events").toBe(total);
  });

  test('TC-AUD-006 - Time format', async ({ auditLog }) => {
    await auditLog.open();
    const times = (await auditLog.readRows()).map((r) => normSpaces(r.time));
    expect(times.length, 'there are events').toBeGreaterThan(0);
    for (const t of times) expect.soft(t, `"${t}" is a date and 12-hour time`).toMatch(TIME_FORMAT);
    expect(new Set(times.map(timeShape)).size, `every row uses the same format (${[...new Set(times.map(timeShape))].join(' | ')})`).toBe(1);
    for (const t of times) expect.soft(t, `"${t}" uses am/pm`).toMatch(/[AaPp]\.?[Mm]\.?$/);
  });

  test.describe('Local time', () => {
    test.use({ timezoneId: 'Asia/Kolkata', locale: 'en-US' });

    test('TC-AUD-007 - Time is accurate and in local time', async ({ auditLog }) => {
      // 1. Note the clock (IST); 2. sign in again
      const startedAt = Date.now();
      expect((await apiLogin(ADMIN)).status()).toBe(200);
      await auditLog.open();

      const login = (await getAudit()).find((a) => a.action === 'login' && a.actor.toLowerCase() === ADMIN.email.toLowerCase() && a.ts >= startedAt - 60_000);
      expect(login, 'the new login is in the log').toBeTruthy();
      expect(Math.abs(login!.ts - startedAt), 'event time within a minute of the real time').toBeLessThan(60_000);

      const row = (await auditLog.readRows()).find((r) => r.actor.toLowerCase() === login!.actor.toLowerCase() && r.action === 'login');
      expect(row, 'login row shown').toBeTruthy();
      expect(normSpaces(row!.time), 'shown in local time (IST), not UTC').toBe(appTime(login!.ts, 'Asia/Kolkata'));
    });
  });

  test('TC-AUD-008 - Change of timezone', async ({ browser }) => {
    const session = await adminSession();
    const open = async (timezoneId: string) => {
      const context = await browser.newContext({ baseURL: test.info().project.use.baseURL, timezoneId, locale: 'en-US' });
      const page = await context.newPage();
      await seedSession(page, session);
      const audit = new AuditLogPage(page);
      audit.session = session;
      await audit.goto(PANEL_PATHS.audit);
      await audit.waitReady();
      return { context, rows: (await audit.readRows()).slice(0, 20) };
    };
    const ist = await open('Asia/Kolkata');
    const utc = await open('UTC');
    try {
      const events = await getAudit();
      const key = (r: { actor: string; action: string; detail: string }) => `${r.actor}|${r.action}|${r.detail}`;
      expect(utc.rows.map(key), 'order unchanged').toEqual(ist.rows.map(key));
      for (const [i, row] of utc.rows.entries()) {
        const ev = events.find((e) => key(e) === key(row) && appTime(e.ts, 'UTC') === normSpaces(row.time));
        expect.soft(ev, `row ${i} shows its time in UTC (${row.time})`).toBeTruthy();
        if (ev) expect.soft(normSpaces(ist.rows[i].time), `row ${i} shifts by the timezone difference`).toBe(appTime(ev.ts, 'Asia/Kolkata'));
      }
    } finally {
      await ist.context.close();
      await utc.context.close();
    }
  });

  test('TC-AUD-009 - Events from a previous year', async ({ page, auditLog }) => {
    const lastYear = new Date().getFullYear() - 1;
    // Mid-year, so no time zone moves it into the current year (31 Dec 18:30 UTC is already 1 Jan in IST).
    const old = fakeEvent(99, { id: 'pw-ev-old', ts: new Date(`${lastYear}-06-15T12:00:00Z`).getTime(), detail: 'Signed in last year' });
    const events = [fakeEvent(1), fakeEvent(2, { action: 'logout', detail: 'Signed out' }), old];
    await mockAudit(page, events);
    observe('The live log has no event from a previous year; the list is mocked (page.route) to show one.');

    await auditLog.open();
    const rows = await auditLog.readRows();
    expect(rows.at(-1)?.detail, 'order correct across the year boundary (old event last)').toBe('Signed in last year');
    const oldTime = normSpaces(rows.at(-1)!.time);
    expect(oldTime, 'year shown (or otherwise distinguishable) for an event from a previous year').toMatch(new RegExp(`${lastYear}|'${String(lastYear).slice(2)}`));
  });

  test('TC-AUD-010 - Events in the same minute', async ({ auditLog }) => {
    await auditLog.open();
    const events = await getAudit();
    for (let i = 1; i < events.length; i++) expect.soft(events[i - 1].ts, 'ordered by exact timestamp').toBeGreaterThanOrEqual(events[i].ts);

    const read = async () => (await auditLog.readRows()).slice(0, 60).map((r) => `${r.time}|${r.actor}|${r.action}|${r.detail}`);
    const first = await read();
    const sameMinute = first.filter((r, i) => i > 0 && r.split('|')[0] === first[i - 1].split('|')[0]).length;
    test.info().annotations.push({ type: 'data', description: `${sameMinute} rows share their minute with the row above` });
    await auditLog.reload();
    await auditLog.waitReady();
    const second = await read();
    await auditLog.reload();
    await auditLog.waitReady();
    const third = await read();
    // New events may arrive meanwhile at the top; compare the overlapping tail.
    const tail = (rows: string[]) => rows.slice(-40);
    expect(tail(second), 'same order after refresh').toEqual(tail(first));
    expect(tail(third), 'same order after a second refresh').toEqual(tail(first));
  });

  test('TC-AUD-011 - Action pill display', async ({ auditLog }) => {
    await reportAgentDeleted(`PW pill check ${Date.now()}`);
    await auditLog.open();
    for (const theme of ['first', 'second']) {
      for (const action of ['login', 'logout', 'agent_deleted']) {
        const pill = auditLog.rows.locator('.pill', { hasText: new RegExp(`^${action}$`) }).first();
        if (!(await pill.count())) {
          observe(`No '${action}' event in the shown rows (${theme} theme).`);
          continue;
        }
        const ratio = await contrastRatio(pill);
        expect.soft(ratio, `'${action}' pill readable in the ${theme} theme (${await auditLog.theme()}): ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(4.5);
      }
      if (theme === 'first') {
        const before = await auditLog.theme();
        await auditLog.themeButton.click();
        await expect.poll(() => auditLog.theme(), { message: 'theme switches' }).not.toBe(before);
      }
    }
  });

  test('TC-AUD-012 - Long detail text', async ({ page, auditLog }) => {
    const name = `PW long agent ${Date.now()} `.padEnd(200, 'x');
    await reportAgentDeleted(name);
    await auditLog.open();
    await auditLog.searchFor(name.slice(0, 30));

    const row = auditLog.rows.filter({ hasText: name.slice(0, 30) }).first();
    await expect(row, 'row with the 200-character agent name').toBeVisible();
    const cell = row.locator('td').nth(3);
    const full = (await cell.innerText()).trim();
    const title = (await cell.getAttribute('title')) ?? '';
    expect(full === name || title === name, 'full text readable (wrap, tooltip or expand)').toBe(true);
    const box = await cell.evaluate((td) => ({ scroll: td.scrollWidth, client: td.clientWidth }));
    expect(box.scroll, 'text wraps or truncates inside its cell').toBeLessThanOrEqual(box.client + 1);
    expect(await pageOverflowX(page), 'table does not break the page width').toBeLessThanOrEqual(1);
  });

  test('TC-AUD-013 - Scrolling 500 rows', async ({ page, auditLog }) => {
    await auditLog.open();
    const tableBox = await auditLog.table.boundingBox();
    const last = auditLog.rows.last();
    await last.scrollIntoViewIfNeeded();
    await expect(last, 'bottom of the list reached').toBeInViewport();
    const tableAfter = await auditLog.table.boundingBox();
    expect(tableAfter?.height, 'no layout jump while scrolling').toBeCloseTo(tableBox?.height ?? 0, 0);

    const headerVisible = await auditLog.table.locator('thead').isVisible() && (await auditLog.table.locator('thead th').first().evaluate((th) => {
      const r = th.getBoundingClientRect();
      return r.bottom > 0 && r.top < innerHeight;
    }));
    if (!headerVisible) {
      observe('Header scrolls away with the rows (not sticky); it is found again by scrolling up.');
      await page.keyboard.press('Home');
      await auditLog.table.locator('thead').scrollIntoViewIfNeeded();
      await expect(auditLog.table.locator('thead'), 'header easy to find again').toBeInViewport();
    }
    observe('Scrolling smoothness is not measurable automatically; layout stability and reaching the end are checked.');
  });

  test('TC-AUD-014 - Empty log', async ({ page, auditLog }) => {
    await mockAudit(page, []);
    observe('The live log is never empty; the list is mocked (page.route) as empty.');
    await auditLog.open();
    await expect(auditLog.empty, "'No events' message").toBeVisible();
    await expect(auditLog.empty).toHaveText(PANEL_TEXT.noEvents);
    await expect(auditLog.count).toHaveText(eventsLabel(0));
    await expect(auditLog.rows).toHaveCount(0);
  });

  test('TC-AUD-015 - New events after refresh', async ({ auditLog }) => {
    await auditLog.open();
    const countBefore = await auditLog.countShown();
    // 1. Another tab/browser performs an action: a sign-in
    const startedAt = Date.now();
    expect((await apiLogin(ADMIN)).status()).toBe(200);
    // 2. Return and refresh
    await auditLog.reload();
    await auditLog.waitReady();
    const newest = (await getAudit())[0];
    expect(newest.ts, 'a new event exists').toBeGreaterThanOrEqual(startedAt - 5_000);
    const top = (await auditLog.readRows())[0];
    expect(top, 'new event appears at the top').toMatchObject({ actor: newest.actor, action: newest.action, detail: newest.detail });
    const countAfter = await auditLog.countShown();
    expect(countAfter, `count updates (${countBefore} -> ${countAfter}; stays when capped)`).toBeGreaterThanOrEqual(countBefore);
    await expect(auditLog.table).toBeVisible({ timeout: PANEL_TIMEOUTS.ui });
  });
});
