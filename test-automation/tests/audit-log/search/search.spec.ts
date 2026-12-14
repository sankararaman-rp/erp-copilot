import { test, expect, observe } from '../../admin-common/support/fixtures';
import { ADMIN } from '../../login/support/test-data';
import { getAudit } from '../../admin-common/support/panels-api';
import { KNOWN_ACTOR, PAYLOADS, eventsLabel } from '../../admin-common/support/panels-config';
import type { AuditLogPage } from '../../admin-common/support/panels.page';
import { TABLE_ROW_CAP, expectedEvents, reportAgentDeleted } from '../support/audit-helpers';

/**
 * Audit log > Search (TC-AUD-028 - 041). The page searches the loaded events in the browser
 * (actor + detail, trimmed, case-insensitive); expected results are computed from the server list.
 */

/** Count label and rows agree with what the search should find. Returns the expected count. */
async function expectSearchResult(auditLog: AuditLogPage, q: string, action = 'all'): Promise<number> {
  const expected = expectedEvents(await getAudit(), { q, action });
  await expect(auditLog.count, `'${q}': count label`).toHaveText(eventsLabel(expected.length));
  await expect(auditLog.rows, `'${q}': rows`).toHaveCount(Math.min(expected.length, TABLE_ROW_CAP));
  return expected.length;
}

/** Every row shown contains `q` in its actor or detail. */
async function expectRowsContain(auditLog: AuditLogPage, q: string): Promise<void> {
  const needle = q.trim().toLowerCase();
  for (const r of await auditLog.readRows()) {
    expect.soft(`${r.actor} ${r.detail}`.toLowerCase(), `row matches '${q}'`).toContain(needle);
  }
}

test.describe('Audit log - Search', () => {
  test.beforeEach(async ({ auditLog }) => {
    await auditLog.open();
  });

  test('TC-AUD-028 - Search by full actor email', async ({ auditLog }) => {
    await auditLog.searchFor(KNOWN_ACTOR);
    const n = await expectSearchResult(auditLog, KNOWN_ACTOR);
    for (const r of await auditLog.readRows()) expect.soft(`${r.actor} ${r.detail}`.toLowerCase()).toContain(KNOWN_ACTOR.toLowerCase());
    if (n === 0) observe(`${KNOWN_ACTOR} has no events in the log now (set AUDIT_KNOWN_ACTOR to an actor that has).`);
    else expect((await auditLog.readRows()).some((r) => r.actor.toLowerCase() === KNOWN_ACTOR.toLowerCase()), "that actor's events shown").toBe(true);
  });

  test('TC-AUD-029 - Search by partial actor', async ({ auditLog }) => {
    for (const q of [KNOWN_ACTOR.split('@')[0].replace(/\d+$/, ''), ADMIN.email.split('@')[1].split('.')[0]]) {
      await auditLog.searchFor(q);
      await expectSearchResult(auditLog, q);
      await expectRowsContain(auditLog, q);
    }
  });

  test('TC-AUD-030 - Search is case-insensitive', async ({ auditLog }) => {
    await auditLog.searchFor(ADMIN.email.toLowerCase());
    const lower = await auditLog.readRows();
    const lowerCount = await auditLog.countShown();
    await auditLog.searchFor(ADMIN.email.toUpperCase());
    expect(await auditLog.countShown(), 'same count as lowercase').toBe(lowerCount);
    expect(await auditLog.readRows(), 'same rows as lowercase').toEqual(lower);
    expect(lowerCount, 'admin has events').toBeGreaterThan(0);
  });

  test('TC-AUD-031 - Search by detail', async ({ auditLog }) => {
    const name = 'Acme Manufacturing Copilot';
    if (!(await getAudit()).some((a) => a.action === 'agent_deleted' && a.detail === name)) {
      await reportAgentDeleted(name); // what the app sends when the seed agent is deleted
      await auditLog.reload();
      await auditLog.waitReady();
    }
    await auditLog.searchFor(name);
    await expectSearchResult(auditLog, name);
    const rows = await auditLog.readRows();
    expect(rows.some((r) => r.action === 'agent_deleted' && r.detail === name), 'agent_deleted row with that detail').toBe(true);
    await expectRowsContain(auditLog, name);
  });

  test('TC-AUD-032 - Search by partial detail', async ({ auditLog }) => {
    await auditLog.searchFor('Signed out');
    await expectSearchResult(auditLog, 'Signed out');
    const out = await auditLog.readRows();
    expect(out.length, 'logout rows found').toBeGreaterThan(0);
    for (const r of out) expect.soft(r.action, "'Signed out' gives logout rows").toBe('logout');

    await auditLog.searchFor('signed');
    await expectSearchResult(auditLog, 'signed');
    const actions = new Set((await auditLog.readRows()).map((r) => r.action));
    expect([...actions], "'signed' gives login and logout rows").toEqual(expect.arrayContaining(['login', 'logout']));
  });

  test('TC-AUD-033 - Search scope matches the placeholder', async ({ auditLog }) => {
    await expect(auditLog.search).toHaveAttribute('placeholder', 'Search actor or detail');
    const events = await getAudit();
    const firstTime = (await auditLog.readRows())[0]?.time.match(/\d{1,2}:\d{2}/)?.[0] ?? '5:47';
    // An action name: found only where actor/detail contain it (the action column is not searched).
    await auditLog.searchFor('agent_deleted');
    await expect(auditLog.count, "'agent_deleted' matches actor/detail only").toHaveText(eventsLabel(expectedEvents(events, { q: 'agent_deleted' }).length));
    // A time: the Time column is not searched either.
    await auditLog.searchFor(firstTime);
    await expect(auditLog.count, `'${firstTime}' matches actor/detail only`).toHaveText(eventsLabel(expectedEvents(events, { q: firstTime }).length));
  });

  test('TC-AUD-034 - Search with no matches', async ({ auditLog, pageErrors }) => {
    await auditLog.searchFor('nomatch123');
    await expect(auditLog.count).toHaveText(eventsLabel(0));
    await expect(auditLog.empty, 'empty-state message').toBeVisible();
    await expect(auditLog.rows).toHaveCount(0);
    expect(pageErrors, 'no error').toEqual([]);
  });

  test('TC-AUD-035 - Clear the search', async ({ auditLog }) => {
    const total = await auditLog.countShown();
    await auditLog.searchFor(KNOWN_ACTOR.split('@')[0].replace(/\d+$/, ''));
    await auditLog.searchFor('');
    await expect(auditLog.count, 'all events back').toHaveText(eventsLabel(total));
  });

  test('TC-AUD-036 - Spaces around text and spaces only', async ({ auditLog }) => {
    const total = await auditLog.countShown();
    await auditLog.searchFor('admin');
    const plain = await auditLog.countShown();
    await auditLog.searchFor('  admin  ');
    expect(await auditLog.countShown(), 'spaces around the term ignored').toBe(plain);
    await auditLog.searchFor('   ');
    await expect(auditLog.count, 'spaces only shows all events').toHaveText(eventsLabel(total));
  });

  test('TC-AUD-037 - Special and regex characters', async ({ auditLog, pageErrors }) => {
    const events = await getAudit();
    for (const q of ['.*', '(', '[', '\\', '+', '@']) {
      await auditLog.searchFor(q);
      await expect(auditLog.count, `'${q}' matched literally`).toHaveText(eventsLabel(expectedEvents(events, { q }).length));
      await expectRowsContain(auditLog, q);
    }
    expect(expectedEvents(events, { q: '@' }).length, "'@' matches emails").toBeGreaterThan(0);
    expect(pageErrors, 'no crash').toEqual([]);
  });

  test('TC-AUD-038 - Very long search text', async ({ auditLog }) => {
    const started = Date.now();
    await auditLog.searchFor(PAYLOADS.longText);
    await expect(auditLog.count).toHaveText(eventsLabel(0));
    expect(Date.now() - started, 'no freeze').toBeLessThan(5_000);
    await expect(auditLog.search, 'page still responds').toBeEditable();
  });

  test('TC-AUD-039 - Script text in search', async ({ auditLog, dialogs }) => {
    await auditLog.searchFor(PAYLOADS.script);
    await expect(auditLog.count).toHaveText(eventsLabel(expectedEvents(await getAudit(), { q: PAYLOADS.script }).length));
    await auditLog.page.waitForTimeout(500);
    expect(dialogs, 'script not executed').toEqual([]);
    expect(await auditLog.table.locator('script').count(), 'treated as text').toBe(0);
    await expect(auditLog.search).toHaveValue(PAYLOADS.script);
  });

  test('TC-AUD-040 - Search combined with action filter', async ({ auditLog }) => {
    const q = KNOWN_ACTOR.split('@')[0].replace(/\d+$/, '');
    await auditLog.filterAction('login');
    await auditLog.searchFor(q);
    const n = await expectSearchResult(auditLog, q, 'login');
    for (const r of await auditLog.readRows()) {
      expect.soft(r.action, 'only login events').toBe('login');
      expect.soft(`${r.actor} ${r.detail}`.toLowerCase(), 'only that actor').toContain(q.toLowerCase());
    }
    if (n === 0) observe(`No login events by '${q}' in the log now.`);
  });

  test('TC-AUD-041 - Fast typing', async ({ auditLog }) => {
    await auditLog.search.click();
    await auditLog.search.pressSequentially('admin', { delay: 5 });
    for (let i = 0; i < 5; i++) await auditLog.search.press('Backspace', { delay: 0 });
    await auditLog.search.pressSequentially('admin', { delay: 5 });
    await expect(auditLog.search).toHaveValue('admin');
    await expectSearchResult(auditLog, 'admin');
    await expectRowsContain(auditLog, 'admin');
  });
});
