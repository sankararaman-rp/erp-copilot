import { test, expect, observe } from '../../admin-common/support/fixtures';
import { getUsers, rawRequest } from '../../dashboard/support/admin-api';
import { USER } from '../../login/support/test-data';
import { exportFrom, exportsMade, importSqlInBrowser, sqlCreatedTables, sqlInsertCounts } from '../../admin-common/support/exports';
import { noteResponse, parseSchema, restoreSampleData, serverCounts, snapshot, tokenOf } from '../../admin-common/support/panels-api';
import { COLLECTIONS, PANEL_TEXT, PANEL_TIMEOUTS, PAYLOADS, SKIP_ERP_RESTORE } from '../../admin-common/support/panels-config';
import { BASELINE_COUNTS, exportSql } from '../support/settings-helpers';

/**
 * Settings > Export current data as SQL (TC-SET-038..052).
 * The file is built in the browser from the ERP snapshot (no export request). Outside claude.ai the app
 * cannot download files, so it copies the SQL to the clipboard; the tests read it from there
 * (exports.ts) and import it into an empty SQLite database with the app's own SQL engine.
 */
const TABLES = COLLECTIONS.map((c) => c.table);
const EXPORT_ENDPOINTS = ['/api/admin/export-sql', '/api/admin/export', '/api/data/export', '/api/data/export.sql'];

test.describe('Settings - Export current data as SQL', () => {
  test('TC-SET-038 - Export downloads a .sql file', async ({ settings, page }) => {
    await settings.open();
    const file = await exportSql(page, settings);
    await expect(settings.toast(PANEL_TEXT.sqlExported), 'export confirmed').toBeVisible({ timeout: PANEL_TIMEOUTS.ui });
    expect(file.text, 'SQL content').toMatch(/^-- ERP Consultant Copilot data export/);
    if (file.via === 'download') expect(file.filename, 'clear .sql file name').toMatch(/\.sql$/);
    else observe('No file name to check: the app copied the SQL to the clipboard (its download name is erp_copilot_export.sql). No progress state is shown; the export is instant.');
  });

  test('TC-SET-039 - All 11 collections in the file', async ({ settings, page }) => {
    await settings.open();
    const { text } = await exportSql(page, settings);
    const created = sqlCreatedTables(text);
    const inserts = sqlInsertCounts(text);
    for (const table of TABLES) {
      expect.soft(created, `CREATE TABLE ${table}`).toContain(table);
      expect.soft(inserts[table] ?? 0, `INSERTs for ${table}`).toBeGreaterThan(0);
    }
  });

  test('TC-SET-040 - Row counts match the cards', async ({ settings, page }) => {
    test.skip(SKIP_ERP_RESTORE, 'SKIP_ERP_RESTORE=1: the sample data is not restored');
    await restoreSampleData();
    await settings.open();
    const counts = sqlInsertCounts((await exportSql(page, settings)).text);
    // The file must match the data the cards show (the server's counts). Whether Restore really brings
    // every collection back to the sample baseline is TC-SET-055's check; here it is only noted.
    const server = await serverCounts();
    for (const table of TABLES) expect.soft(counts[table] ?? 0, `${table} rows = card count`).toBe(server[table]);
    const offBaseline = TABLES.filter((t) => server[t] !== BASELINE_COUNTS[t]).map((t) => `${t}: ${server[t]} (baseline ${BASELINE_COUNTS[t]})`);
    if (offBaseline.length) observe(`After Restore the data is not at the sample baseline: ${offBaseline.join(', ')}`);
  });

  test('TC-SET-041 - Export reflects current data', async ({ settings, page, records }) => {
    const company = await records.create('companies', { name: `PW QA Test Industries ${Date.now() % 100000}` });
    await settings.open(); // fresh page load: fresh snapshot
    const { text } = await exportSql(page, settings);
    expect(text, 'new record in the export').toContain(String(company.name).replace(/'/g, "''"));
    expect(text).toContain(`'${company.company_id}'`);
  });

  test('TC-SET-042 - SQL file imports without errors', async ({ settings, page }) => {
    await settings.open();
    const { text } = await exportSql(page, settings);
    const imported = await importSqlInBrowser(page, text);
    expect(imported.errors, 'no syntax errors').toEqual([]);
    const server = await serverCounts();
    for (const table of TABLES) expect.soft(imported.counts[table], `${table} rows after import`).toBe(server[table]);
    if (imported.skipped.length) observe(`Imported into SQLite (the DDL's dialect); skipped MySQL session statements: ${imported.skipped.join(' | ')}`);
  });

  test('TC-SET-043 - Data types in the file', async ({ settings, page }) => {
    await settings.open();
    const { text } = await exportSql(page, settings);
    expect(text, "no 'null' / 'undefined' text values").not.toMatch(/'(null|undefined|NaN)'/i);
    const imported = await importSqlInBrowser(page, text);
    const schema = parseSchema((await snapshot()).schema);
    for (const table of TABLES) {
      for (const col of schema[table]?.columns ?? []) {
        if (/^(INTEGER|REAL|NUMERIC|DECIMAL|FLOAT|DOUBLE)/.test(col.type)) {
          const [[textValues]] = await imported.query(`SELECT COUNT(*) FROM ${table} WHERE typeof(${col.name}) = 'text'`);
          expect.soft(textValues, `${table}.${col.name}: numbers unquoted`).toBe(0);
        }
        if (col.type === 'DATE') {
          const [[bad]] = await imported.query(
            `SELECT COUNT(*) FROM ${table} WHERE ${col.name} IS NOT NULL AND ${col.name} NOT GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]*'`,
          );
          expect.soft(bad, `${table}.${col.name}: consistent dates`).toBe(0);
        }
      }
    }
  });

  test('TC-SET-044 - Quotes and SQL injection text escaped', async ({ settings, page, records }) => {
    const names = [PAYLOADS.quote, PAYLOADS.backslash, PAYLOADS.sqlInjection, ...PAYLOADS.unicode].map((n, i) => `PW ${i} ${n}`);
    for (const name of names) await records.create('companies', { name });
    await settings.open();
    const { text } = await exportSql(page, settings);
    const imported = await importSqlInBrowser(page, text);
    expect(imported.errors, 'imports cleanly').toEqual([]);
    expect(Object.keys(imported.counts), 'no injected DROP ran').toContain('companies');
    const stored = (await imported.query("SELECT name FROM companies WHERE name LIKE 'PW %'")).map((r) => String(r[0]));
    for (const name of names) expect.soft(stored, `${name} intact after import (UTF-8)`).toContain(name);
  });

  test('TC-SET-045 - Relationships preserved', async ({ settings, page }) => {
    await settings.open();
    const imported = await importSqlInBrowser(page, (await exportSql(page, settings)).text);
    const schema = parseSchema((await snapshot()).schema);
    for (const table of TABLES) {
      for (const fk of schema[table]?.foreignKeys ?? []) {
        const [[orphans]] = await imported.query(
          `SELECT COUNT(*) FROM ${table} c LEFT JOIN ${fk.table} p ON c.${fk.column} = p.${fk.refColumn} WHERE c.${fk.column} IS NOT NULL AND p.${fk.refColumn} IS NULL`,
        );
        expect.soft(orphans, `${table}.${fk.column} -> ${fk.table}.${fk.refColumn}: every link resolves`).toBe(0);
      }
    }
    expect(await imported.query('PRAGMA foreign_key_check'), 'foreign keys valid').toEqual([]);
  });

  test('TC-SET-046 - Only ERP data exported', async ({ settings, page }) => {
    await settings.open();
    const { text } = await exportSql(page, settings);
    const extra = sqlCreatedTables(text).filter((t) => !TABLES.includes(t as (typeof TABLES)[number]));
    expect(extra, 'no tables besides the 11 ERP collections').toEqual([]);
    expect(text, 'no passwords, hashes, tokens or API keys').not.toMatch(PANEL_TEXT.secret);
    const emails = (await getUsers()).map((u) => u.email.toLowerCase());
    const lower = text.toLowerCase();
    expect(emails.filter((e) => lower.includes(e)), 'no user accounts').toEqual([]);
    expect(text, 'no chats or audit data').not.toMatch(/INSERT INTO\s+["'`]?(users|sessions|audit\w*|chats?)\b/i);
  });

  test('TC-SET-047 - Empty collection', async ({ settings, page }) => {
    // Simulated: the snapshot the page loads has no Budgets (an empty collection), without touching MongoDB.
    await page.route('**/api/data/snapshot', async (route) => {
      const res = await route.fetch();
      const body = await res.json();
      body.tables.budgets = [];
      await route.fulfill({ response: res, json: body });
    });
    await settings.open();
    const { text } = await exportSql(page, settings);
    expect(sqlCreatedTables(text), 'table still created').toContain('budgets');
    expect(sqlInsertCounts(text).budgets ?? 0, 'no INSERTs').toBe(0);
    const imported = await importSqlInBrowser(page, text);
    expect(imported.errors, 'file still valid').toEqual([]);
    expect(imported.counts.budgets).toBe(0);
    observe('Empty collection simulated by serving the page a snapshot without budgets.');
  });

  test('TC-SET-048 - Export speed', async ({ settings, page }) => {
    await settings.open();
    const started = Date.now();
    const { text } = await exportFrom(page, () => settings.exportSql.click(), PANEL_TIMEOUTS.sqlExportBudget + 5_000);
    const took = Date.now() - started;
    test.info().annotations.push({ type: 'timing', description: `SQL export of ~${Object.values(sqlInsertCounts(text)).reduce((a, b) => a + b, 0)} rows: ${took} ms` });
    expect(took, `export within ${PANEL_TIMEOUTS.sqlExportBudget} ms`).toBeLessThanOrEqual(PANEL_TIMEOUTS.sqlExportBudget);
  });

  test('TC-SET-049 - Double click', async ({ settings, page, pageErrors, failedRequests }) => {
    await settings.open();
    const before = await exportsMade(page);
    await settings.exportSql.dblclick();
    await expect.poll(() => exportsMade(page), { message: 'export happened', timeout: PANEL_TIMEOUTS.ui }).toBeGreaterThan(before);
    await page.waitForTimeout(1_000);
    expect(failedRequests.filter((r) => /^5\d\d /.test(r)), 'no server error').toEqual([]);
    expect(pageErrors, 'no script errors').toEqual([]);
    expect((await exportsMade(page)) - before, 'one export per click at most').toBeLessThanOrEqual(2);
  });

  test('TC-SET-050 - Export fails', async ({ settings, page }) => {
    await settings.open();
    // The export makes no request to block; make the hand-over fail instead: the browser download
    // (a blob link - js/app.js downloadFile) and then the clipboard fallback.
    await page.evaluate(() => {
      URL.createObjectURL = () => {
        throw new Error('blocked');
      };
      Object.defineProperty(navigator.clipboard, 'writeText', { value: () => Promise.reject(new Error('blocked')), configurable: true });
    });
    const before = await exportsMade(page);
    await settings.exportSql.click();
    await expect(settings.errorToasts, 'error message').toBeVisible({ timeout: PANEL_TIMEOUTS.ui });
    expect(await exportsMade(page), 'no file saved silently').toBe(before);
    observe('Export failure simulated by making the download and the clipboard fallback fail (the export itself makes no request).');
  });

  test('TC-SET-051 - User role cannot export', async () => {
    const token = await tokenOf(USER);
    for (const path of EXPORT_ENDPOINTS) {
      const res = await rawRequest('GET', path, token);
      await noteResponse(`GET ${path} (user token)`, res);
      expect(res.status(), `${path}: refused`).toBeGreaterThanOrEqual(400);
    }
    const snap = await rawRequest('GET', '/api/data/snapshot', token);
    await noteResponse('GET /api/data/snapshot (user token)', snap);
    observe(
      `The SQL file is built in the admin's browser; there is no export endpoint. Users read the ERP snapshot for Chat (read only): GET /api/data/snapshot answered ${snap.status()}.`,
    );
  });

  test('TC-SET-052 - No token on export', async () => {
    for (const path of [...EXPORT_ENDPOINTS, '/api/data/snapshot']) {
      const res = await rawRequest('GET', path);
      await noteResponse(`GET ${path} (no token)`, res);
      expect([401, 404], `${path}: refused without a token`).toContain(res.status());
    }
    expect((await rawRequest('GET', '/api/data/snapshot')).status(), 'the data behind the export needs a token').toBe(401);
  });
});
