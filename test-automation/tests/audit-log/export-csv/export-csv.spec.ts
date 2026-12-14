import { test, expect, observe, openAppAs } from '../../admin-common/support/fixtures';
import { rawRequest } from '../../dashboard/support/admin-api';
import { USER } from '../../login/support/test-data';
import { expectRefused, getAudit, tokenOf } from '../../admin-common/support/panels-api';
import { PANEL_PATHS, PANEL_TEXT, PANEL_TIMEOUTS, PAYLOADS } from '../../admin-common/support/panels-config';
import { exportFrom, exportsMade, parseCsv, type ExportedFile } from '../../admin-common/support/exports';
import type { AuditLogPage } from '../../admin-common/support/panels.page';
import { isLiveFormula, reportAgentDeleted } from '../support/audit-helpers';

/**
 * Audit log > Export CSV (TC-AUD-054 - 063). The file is built in the browser. Outside claude.ai the app
 * cannot download files and copies the CSV to the clipboard instead; the tests read it from there
 * (exports.ts). File-name checks only apply when the browser really downloads.
 */

async function exportCsv(auditLog: AuditLogPage): Promise<{ file: ExportedFile; header: string[]; rows: string[][] }> {
  const file = await exportFrom(auditLog.page, () => auditLog.exportButton.click());
  const [header, ...rows] = parseCsv(file.text.replace(/\n$/, ''));
  return { file, header, rows };
}

const col = (header: string[], name: string) => header.findIndex((h) => h.trim().toLowerCase() === name.toLowerCase());

test.describe('Audit log - Export CSV', () => {
  test.beforeEach(async ({ auditLog }) => {
    await auditLog.open();
  });

  test('TC-AUD-054 - Export CSV downloads a file', async ({ auditLog }) => {
    const { file, header } = await exportCsv(auditLog);
    expect(header.length, 'a CSV file is produced').toBeGreaterThan(1);
    if (file.via === 'download') {
      expect(file.filename, 'clear .csv file name').toMatch(/audit.*\.csv$/i);
    } else {
      await expect(auditLog.toast(PANEL_TEXT.auditExported), 'user told where the file went').toBeVisible({ timeout: PANEL_TIMEOUTS.ui });
      observe('No file download in this browser: the app copied the CSV to the clipboard (saveFile without the claude.ai download capability). The file name (audit-log.csv in js/app.js) could not be checked.');
      expect(file.via, 'a .csv file downloads').toBe('download');
    }
  });

  test('TC-AUD-055 - CSV columns and values', async ({ auditLog }) => {
    const { header, rows } = await exportCsv(auditLog);
    expect(header, 'Time, Actor, Action, Detail columns').toEqual(expect.arrayContaining(['Time', 'Actor', 'Action', 'Detail']));
    const ui = (await auditLog.readRows()).slice(0, 20);
    for (const [i, r] of ui.entries()) {
      expect.soft(rows[i]?.[col(header, 'Actor')], `row ${i} actor`).toBe(r.actor);
      expect.soft(rows[i]?.[col(header, 'Action')], `row ${i} action`).toBe(r.action);
      expect.soft(rows[i]?.[col(header, 'Detail')], `row ${i} detail`).toBe(r.detail);
    }
  });

  test('TC-AUD-056 - CSV row count', async ({ auditLog }) => {
    const shown = await auditLog.countShown();
    const { rows } = await exportCsv(auditLog);
    expect(rows.length, 'data rows equal the events count shown').toBe(shown);
  });

  test('TC-AUD-057 - Export follows search and filter', async ({ auditLog }) => {
    await auditLog.filterAction('login');
    await auditLog.searchFor('admin');
    const filtered = await auditLog.countShown();
    const total = (await getAudit()).length;
    const { rows, header } = await exportCsv(auditLog);
    const exportsAll = rows.length === total && rows.length !== filtered;
    test.info().annotations.push({ type: 'export', description: `filtered ${filtered}, total ${total}, exported ${rows.length}` });
    if (exportsAll) {
      await expect(auditLog.layout.getByText(/export(s)? (all|the (full|whole|entire))|full log/i), 'UI says the full log is exported').toBeVisible();
    } else {
      expect(rows.length, 'only the filtered rows exported').toBe(filtered);
      for (const r of rows) expect.soft(r[col(header, 'Action')]).toBe('login');
    }
  });

  test('TC-AUD-058 - Timestamps in CSV', async ({ auditLog }) => {
    const { header, rows } = await exportCsv(auditLog);
    const t = col(header, 'Time');
    for (const r of rows.slice(0, 200)) {
      expect.soft(r[t], 'full date with year and time, timezone clear (ISO 8601)').toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/);
    }
    const events = await getAudit();
    expect(new Date(rows[0][t]).getTime(), 'first time is the newest event').toBe(events[0].ts);
  });

  test('TC-AUD-059 - Commas, quotes, line breaks and Unicode', async ({ auditLog }) => {
    const name = `PW Acme, "Test"\nCopilot ₹ é ${Date.now()}`;
    await reportAgentDeleted(name); // what the app sends when an agent with that name is deleted
    await auditLog.reload();
    await auditLog.waitReady();

    const { file, header, rows } = await exportCsv(auditLog);
    for (const [i, r] of rows.entries()) expect.soft(r.length, `row ${i}: no shifted columns`).toBe(header.length);
    const detail = col(header, 'Detail');
    expect(rows.some((r) => r[detail] === name), 'comma, quotes, line break and Unicode survive').toBe(true);
    expect(file.text, 'UTF-8 text kept').toContain('₹ é');
    observe('Opening the file in Excel and Google Sheets is manual; the CSV is parsed with RFC 4180 rules instead.');
  });

  test('TC-AUD-060 - CSV formula injection', async ({ auditLog }) => {
    const stamp = Date.now();
    const names = [PAYLOADS.csvFormula, ...PAYLOADS.formulaStarts].map((n) => `${n} ${stamp}`);
    for (const n of names) await reportAgentDeleted(n);
    await auditLog.reload();
    await auditLog.waitReady();

    const { header, rows } = await exportCsv(auditLog);
    const detail = col(header, 'Detail');
    for (const n of names) {
      const cell = rows.map((r) => r[detail]).find((d) => d?.includes(String(stamp)) && d.replace(/^'/, '') === n);
      expect.soft(cell, `"${n}" exported`).toBeTruthy();
      if (cell) expect.soft(isLiveFormula(cell), `"${n}" neutralised (e.g. prefixed with an apostrophe)`).toBe(false);
    }
  });

  test('TC-AUD-061 - Export with no rows', async ({ auditLog, pageErrors }) => {
    await auditLog.searchFor('nomatch123');
    await expect(auditLog.count).toHaveText('0 events');
    if (await auditLog.exportButton.isDisabled()) {
      observe('Export CSV is disabled when there are no rows.');
      return;
    }
    const { rows } = await exportCsv(auditLog);
    expect(rows.length, 'header-only file when no rows match').toBe(0);
    expect(pageErrors).toEqual([]);
  });

  test('TC-AUD-062 - Repeated export clicks', async ({ page, auditLog, failedRequests }) => {
    const before = await exportsMade(page);
    await auditLog.exportButton.click();
    await auditLog.exportButton.click();
    await auditLog.exportButton.click();
    await expect.poll(() => exportsMade(page), { message: 'files produced' }).toBeGreaterThan(before);
    expect((await exportsMade(page)) - before, 'at most one file per click').toBeLessThanOrEqual(3);
    await expect(auditLog.errorToasts, 'no error').toHaveCount(0);
    expect(failedRequests.filter((f) => /^5\d\d/.test(f)), 'no server error').toEqual([]);
  });

  test('TC-AUD-063 - User role cannot export', async ({ browser }) => {
    const token = await tokenOf(USER);
    for (const path of ['/api/admin/audit/export', '/api/admin/audit.csv', '/api/admin/audit?format=csv', '/api/admin/audit']) {
      await expectRefused(await rawRequest('GET', path, token), [403, 404], `GET ${path} with a user token`, /"audit"\s*:|Signed in with|actor/i);
    }
    const { page } = await openAppAs(browser, USER, PANEL_PATHS.audit);
    try {
      await expect(page.getByTestId('page-access-denied'), 'user sees access denied, no Export CSV').toBeVisible({ timeout: PANEL_TIMEOUTS.ready });
      await expect(page.getByTestId('adm-btn-export-audit')).toHaveCount(0);
    } finally {
      await page.context().close();
    }
    observe('The CSV is built in the browser from GET /api/admin/audit; that request (and any export route) must refuse a user token.');
  });
});
