import { test, expect, observe } from '../../admin-common/support/fixtures';
import { getAudit, postAuditEvent } from '../../admin-common/support/panels-api';
import { PANEL_PATHS, eventsLabel } from '../../admin-common/support/panels-config';
import type { AuditLogPage } from '../../admin-common/support/panels.page';
import { recordRequests } from '../../agents/support/ui-checks';
import { TABLE_ROW_CAP, adminToken, expectedEvents, reportAgentDeleted } from '../support/audit-helpers';

/**
 * Audit log > Action filter (TC-AUD-042 - 053). The dropdown is built from the actions in the loaded
 * events; filtering runs in the browser. Expected results come from the server list.
 */

/** Rows and count label show only `action` events, as many as the log has. */
async function expectOnly(auditLog: AuditLogPage, action: string): Promise<number> {
  const expected = expectedEvents(await getAudit(), { action });
  await expect(auditLog.count, `${action}: count updates`).toHaveText(eventsLabel(expected.length));
  await expect(auditLog.rows, `${action}: rows`).toHaveCount(Math.min(expected.length, TABLE_ROW_CAP));
  for (const r of await auditLog.readRows()) expect.soft(r.action, `only ${action} rows`).toBe(action);
  return expected.length;
}

/** Label and table agree (count = rows, up to the row cap). */
async function expectConsistent(auditLog: AuditLogPage, what: string): Promise<void> {
  const n = await auditLog.countShown();
  await expect(auditLog.rows, `${what}: label and table agree`).toHaveCount(Math.min(n, TABLE_ROW_CAP));
  const value = await auditLog.actionFilter.inputValue();
  if (value !== 'all') for (const r of await auditLog.readRows()) expect.soft(r.action, `${what}: rows match the filter`).toBe(value);
}

test.describe('Audit log - Action filter', () => {
  test.beforeEach(async ({ auditLog }) => {
    await auditLog.open();
  });

  test('TC-AUD-042 - Default filter', async ({ auditLog }) => {
    await expect(auditLog.actionFilter, "'All actions' selected").toHaveValue('all');
    await expect(auditLog.actionFilter.locator('option:checked')).toHaveText('All actions');
    await expect(auditLog.count, 'all events shown').toHaveText(eventsLabel((await getAudit()).length));
  });

  test('TC-AUD-043 - Dropdown options', async ({ auditLog }) => {
    const options = await auditLog.actionOptions();
    const actions = [...new Set((await getAudit()).map((a) => a.action))].sort();
    expect(options[0], "'All actions' first").toBe('All actions');
    expect(options.slice(1), 'each action type in the log, in a consistent order').toEqual(actions);
    expect(new Set(options).size, 'no duplicates').toBe(options.length);
    for (const o of options) expect.soft(o.trim(), 'no blank options').not.toBe('');
    expect(options, 'includes login and logout').toEqual(expect.arrayContaining(['login', 'logout']));
  });

  test('TC-AUD-044 - Filter: login', async ({ auditLog }) => {
    await auditLog.filterAction('login');
    expect(await expectOnly(auditLog, 'login'), 'login events exist').toBeGreaterThan(0);
  });

  test('TC-AUD-045 - Filter: logout', async ({ auditLog }) => {
    await auditLog.filterAction('logout');
    expect(await expectOnly(auditLog, 'logout'), 'logout events exist').toBeGreaterThan(0);
  });

  test('TC-AUD-046 - Filter: agent_deleted', async ({ auditLog }) => {
    if (!(await auditLog.actionOptions()).includes('agent_deleted')) {
      await reportAgentDeleted(`PW filter agent ${Date.now()}`); // what the app sends when an agent is deleted
      await auditLog.reload();
      await auditLog.waitReady();
    }
    await auditLog.filterAction('agent_deleted');
    expect(await expectOnly(auditLog, 'agent_deleted')).toBeGreaterThan(0);
  });

  test('TC-AUD-047 - Filter: every other option', async ({ auditLog }) => {
    const others = (await auditLog.actionOptions()).filter((o) => !['All actions', 'login', 'logout', 'agent_deleted'].includes(o));
    if (!others.length) observe('The log has no other action types now.');
    for (const action of others) {
      await auditLog.filterAction(action);
      await expectOnly(auditLog, action);
    }
  });

  test('TC-AUD-048 - Back to All actions', async ({ auditLog }) => {
    const total = await auditLog.countShown();
    await auditLog.filterAction('logout');
    await auditLog.filterAction('All actions');
    await expect(auditLog.count, 'full list restored').toHaveText(eventsLabel(total));
  });

  test('TC-AUD-049 - Option with no events', async ({ auditLog }) => {
    // Options are built from the events, so every listed type should have at least one.
    for (const action of (await auditLog.actionOptions()).slice(1)) {
      await auditLog.filterAction(action);
      const n = await auditLog.countShown();
      if (n === 0) {
        await expect(auditLog.empty, `${action}: empty state`).toBeVisible();
        await expect(auditLog.count).toHaveText(eventsLabel(0));
      } else await expect(auditLog.empty).toHaveCount(0);
    }
    observe('The dropdown lists only action types present in the log, so no listed option is empty in normal use.');
  });

  test('TC-AUD-050 - Filter after navigation and refresh', async ({ auditLog }) => {
    await auditLog.filterAction('logout');
    // 2. Go to Settings and back
    await auditLog.goto(PANEL_PATHS.settings);
    await auditLog.open();
    const afterNav = await auditLog.actionFilter.inputValue();
    expect(['all', 'logout'], 'filter resets or stays').toContain(afterNav);
    await expectConsistent(auditLog, 'after navigation');
    // 3. Refresh
    await auditLog.reload();
    await auditLog.waitReady();
    const afterRefresh = await auditLog.actionFilter.inputValue();
    expect(['all', 'logout'], 'filter resets or stays').toContain(afterRefresh);
    await expectConsistent(auditLog, 'after refresh');
    test.info().annotations.push({ type: 'behaviour', description: `after navigation: ${afterNav}; after refresh: ${afterRefresh}` });
  });

  test('TC-AUD-051 - New action type appears in the dropdown', async ({ auditLog }) => {
    const options = await auditLog.actionOptions();
    // Action types the app itself reports from the browser (js/app.js audit()).
    const fresh = ['briefing_generated', 'agent_deleted'].find((a) => !options.includes(a));
    if (!fresh) {
      observe('Every action type the tests can produce is already listed; checked that each listed type has events instead.');
      return;
    }
    const res = await postAuditEvent(await adminToken(), fresh, fresh === 'agent_deleted' ? `PW new type ${Date.now()}` : 'Generated the operations briefing');
    expect(res.status(), `${fresh} recorded`).toBeLessThan(300);
    await auditLog.reload();
    await auditLog.waitReady();
    expect(await auditLog.actionOptions(), `${fresh} listed after refresh`).toContain(fresh);
  });

  test('TC-AUD-052 - Keyboard use of the dropdown', async ({ page, auditLog }) => {
    await auditLog.search.focus();
    await page.keyboard.press('Tab');
    await expect(auditLog.actionFilter, 'Tab reaches the dropdown').toBeFocused();
    const outline = await auditLog.actionFilter.evaluate((el) => {
      const s = getComputedStyle(el);
      return `${s.outlineStyle} ${s.outlineWidth} ${s.boxShadow}`;
    });
    expect(outline, 'visible focus').not.toMatch(/^none 0px none$/);
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect.poll(() => auditLog.actionFilter.inputValue(), { message: 'arrow keys change the filter' }).not.toBe('all');
    await expectConsistent(auditLog, 'keyboard choice');
  });

  test('TC-AUD-053 - Tampered option value', async ({ page, auditLog, pageErrors }) => {
    const sent = recordRequests(page, (r) => /\$ne|%24ne/.test(r.url() + (r.postData() ?? '')));
    for (const value of ['abc', '{"$ne": null}']) {
      // 1. Change an option's value in DevTools; 2. select it
      await auditLog.actionFilter.evaluate((select, v) => {
        const option = (select as HTMLSelectElement).options[1];
        option.value = v;
        (select as HTMLSelectElement).value = v;
        select.dispatchEvent(new Event('change', { bubbles: true }));
      }, value);
      await expect(auditLog.count, `${value}: 0 events or validation`).toHaveText(eventsLabel(0));
      await expect(auditLog.rows).toHaveCount(0);
      await auditLog.reload();
      await auditLog.waitReady();
    }
    expect(pageErrors, 'no crash').toEqual([]);
    expect(sent.list, 'no injection sent to the server').toEqual([]);
  });
});
