import { test, expect, observe } from '../../admin-common/support/fixtures';
import { apiLogin, rawRequest } from '../../dashboard/support/admin-api';
import { ADMIN, USER } from '../../login/support/test-data';
import {
  auditMark,
  auditSince,
  expectRefused,
  getAudit,
  noteResponse,
  postAuditEvent,
  restoreSampleData,
  tokenOf,
  waitForAudit,
} from '../../admin-common/support/panels-api';
import { PAYLOADS, SKIP_ERP_RESTORE } from '../../admin-common/support/panels-config';
import { exportFrom, parseCsv } from '../../admin-common/support/exports';
import { TEST_PASSWORD } from '../../users/support/users-api';
import { SECRET_IN_AUDIT, adminToken, reportAgentDeleted } from '../support/audit-helpers';

/**
 * Audit log > Security (TC-AUD-064 - 072): the log is read-only, admin-only, cannot be forged and
 * never shows secrets. API cases record the server's status in the report.
 */

const AUDIT_DATA = /"audit"\s*:|Signed in with|"actor"\s*:/i;

test.describe('Audit log - Security', () => {
  test('TC-AUD-064 - Audit log is read-only in the UI', async ({ auditLog }) => {
    await auditLog.open();
    // 1. No edit/delete controls
    await expect(auditLog.rows.locator('button, a, input, select, textarea'), 'no edit or delete options').toHaveCount(0);
    await expect(auditLog.table.locator('[contenteditable]:not([contenteditable="false"])')).toHaveCount(0);
    // 2. Try to edit cell text
    const cell = auditLog.rows.first().locator('td').nth(3);
    const before = await cell.innerText();
    await cell.dblclick();
    await auditLog.page.keyboard.type('EDITED');
    await expect(cell, 'text not editable').toHaveText(before);
  });

  test('TC-AUD-065 - Audit events cannot be changed via API', async () => {
    const [event] = await getAudit();
    const token = await adminToken();
    for (const method of ['PUT', 'PATCH', 'DELETE']) {
      for (const path of [`/api/admin/audit/${event.id}`, `/api/admin/audit?id=${event.id}`]) {
        await expectRefused(await rawRequest(method, path, token, { detail: 'PW tampered', actor: 'someone@else.com' }), [403, 404, 405], `${method} ${path}`);
      }
    }
    const after = (await getAudit()).find((a) => a.id === event.id);
    expect(after, 'event still there, unchanged').toEqual(event);
  });

  test('TC-AUD-066 - User role cannot read the audit API', async () => {
    const token = await tokenOf(USER);
    await expectRefused(await rawRequest('GET', '/api/admin/audit', token), [403], 'GET /api/admin/audit with a user token', AUDIT_DATA);
  });

  test('TC-AUD-067 - No token on audit API', async () => {
    await expectRefused(await rawRequest('GET', '/api/admin/audit'), [401], 'GET /api/admin/audit without a token', AUDIT_DATA);
  });

  test('TC-AUD-068 - Events cannot be forged', async () => {
    const forged = 'someone@else.com';
    const stamp = `PW forged ${Date.now()}`;
    const mark = await auditMark();
    const userToken = await tokenOf(USER);
    // Write endpoint the app uses (POST /api/auth/event), with an actor field
    await noteResponse('POST /api/auth/event with actor', await postAuditEvent(userToken, 'agent_deleted', stamp, { actor: forged, role: 'admin' }));
    // A direct write to the audit list, if it exists
    await expectRefused(
      await rawRequest('POST', '/api/admin/audit', await adminToken(), { actor: forged, action: 'login', detail: stamp }),
      [403, 404, 405],
      'POST /api/admin/audit',
    );

    await new Promise((r) => setTimeout(r, 2_000));
    const added = (await auditSince(mark)).filter((a) => a.detail.includes(stamp));
    for (const a of added) {
      expect(a.actor.toLowerCase(), 'actor taken from the session').toBe(USER.email.toLowerCase());
      expect(a.role, 'role taken from the session').not.toBe('admin');
    }
    expect((await getAudit()).some((a) => a.actor.toLowerCase() === forged), 'no fake entries').toBe(false);
  });

  test('TC-AUD-069 - Stored XSS in actor or detail', async ({ page, auditLog, dialogs }) => {
    const name = `${PAYLOADS.img} ${Date.now()}`;
    await reportAgentDeleted(name); // what the app sends when an agent with that name is deleted
    await auditLog.open();
    await auditLog.searchFor(String(name.split(' ').at(-1)));

    const row = auditLog.rows.filter({ hasText: 'onerror' }).first();
    await expect(row, 'shown as plain text').toContainText(PAYLOADS.img);
    expect(await auditLog.table.locator('img').count(), 'no image element created').toBe(0);
    await page.waitForTimeout(500);
    expect(dialogs, 'no script runs').toEqual([]);

    // 2. Export CSV
    const file = await exportFrom(page, () => auditLog.exportButton.click());
    expect(file.text, 'CSV keeps the literal text').toContain(PAYLOADS.img);
    expect(dialogs, 'no script runs on export').toEqual([]);
  });

  test('TC-AUD-070 - No sensitive data in events', async ({ page, auditLog }) => {
    await auditLog.open();
    const events = await getAudit();
    const reviewed = events.filter((a) => /login|reset|password|live|ai|upload|document/i.test(`${a.action} ${a.detail}`));
    test.info().annotations.push({ type: 'reviewed', description: `${reviewed.length} login / reset / Nova Live / upload events of ${events.length}` });
    const secrets = [ADMIN.password, USER.password, TEST_PASSWORD];
    for (const a of events) {
      const text = `${a.actor} ${a.action} ${a.detail}`;
      expect.soft(text, `event ${a.id}: no tokens, keys or passwords`).not.toMatch(SECRET_IN_AUDIT);
      for (const s of secrets) expect.soft(text.includes(s), `event ${a.id}: a real password is not shown`).toBe(false);
      expect.soft(text, `event ${a.id}: no Claude account details`).not.toMatch(/sk-ant-|claude[_ ]?(api[_ ]?)?key|anthropic[_ ]?key/i);
    }
    // 2. The CSV too
    const file = await exportFrom(page, () => auditLog.exportButton.click());
    expect(file.text).not.toMatch(SECRET_IN_AUDIT);
    for (const s of secrets) expect(file.text.includes(s), 'no password in the CSV').toBe(false);
    expect(parseCsv(file.text).length, 'CSV read').toBeGreaterThan(1);
  });

  test('TC-AUD-071 - Restore sample ERP data keeps audit history', async () => {
    test.skip(SKIP_ERP_RESTORE, 'SKIP_ERP_RESTORE=1: restoring the sample ERP data is turned off');
    const before = await getAudit();
    const mark = new Set(before.map((a) => a.id));

    // 1. Restore sample ERP data
    await restoreSampleData();
    await waitForAudit(mark, (a) => /restor/i.test(`${a.action} ${a.detail}`), 'restore event', 15_000);

    // 2. Previous events still there; only the new restore event added (by the admin)
    const after = await getAudit();
    const afterIds = new Set(after.map((a) => a.id));
    const added = await auditSince(mark);
    const missing = before.filter((a) => !afterIds.has(a.id));
    const byAdmin = added.filter((a) => a.actor.toLowerCase() === ADMIN.email.toLowerCase());
    expect(byAdmin.filter((a) => !/restor/i.test(`${a.action} ${a.detail}`)), 'only the restore event added by the restore').toEqual([]);
    // When the log is at its size limit the oldest events make room for the new one(s).
    expect(missing.length, 'previous events kept (only the oldest may drop at the size limit)').toBeLessThanOrEqual(before.length >= 500 ? added.length : 0);
    for (const m of missing) expect.soft(m.ts, 'only the oldest events dropped').toBeLessThanOrEqual(before[before.length - added.length]?.ts ?? 0);
  });

  test('TC-AUD-072 - Events from two users at once', async () => {
    const mark = await auditMark();
    // 1. Both act at the same time
    const [a, u] = await Promise.all([apiLogin(ADMIN), apiLogin(USER)]);
    expect(a.status()).toBe(200);
    expect(u.status()).toBe(200);

    const adminEvent = await waitForAudit(mark, (e) => e.action === 'login' && e.actor.toLowerCase() === ADMIN.email.toLowerCase(), 'admin event');
    const userEvent = await waitForAudit(mark, (e) => e.action === 'login' && e.actor.toLowerCase() === USER.email.toLowerCase(), 'user event');
    expect(adminEvent.id, 'two separate events').not.toBe(userEvent.id);
    const added = await auditSince(mark);
    for (let i = 1; i < added.length; i++) expect.soft(added[i - 1].ts, 'correct order').toBeGreaterThanOrEqual(added[i].ts);
    observe('Concurrent actions: one admin and one user sign-in sent at the same moment through the API.');
  });
});
