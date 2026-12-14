import { test, expect, observe } from '../../admin-common/support/fixtures';
import { findColumn, maybeColumn, serverCounts, snapshot, tableInfo, type Row } from '../../admin-common/support/panels-api';
import {
  PANEL_PATHS,
  PANEL_TEXT,
  PANELS,
  SAMPLE_COMPANIES,
  collection,
  pagesFor,
  recordsLabel,
  type TableName,
} from '../../admin-common/support/panels-config';
import type { ErpDataPage } from '../../admin-common/support/panels.page';
import { cellText, headerOf, idsOnPage } from '../support/erp-view-helpers';

/**
 * ERP Data > a collection's records view (Companies, ERP Modules, ...).
 * Columns are the SQL columns of the snapshot (header = column name with "_" shown as a space),
 * 25 rows per page, rows in the order the server sent them. Which collection is open is NOT in the
 * URL (the hash stays #admin-database). The snapshot stands in for MongoDB in the data checks.
 */

/** Opens a collection and checks title, 'N records' and 'Page 1 of N' against the server count. */
async function openAndCheckCounts(erp: ErpDataPage, table: TableName): Promise<number> {
  const { label } = collection(table);
  const count = (await serverCounts())[table];
  await erp.open();
  await erp.openCollection(label);
  await expect(erp.tableName, 'title').toHaveText(label);
  await expect(erp.rowCount, 'records label').toHaveText(recordsLabel(count));
  await expect(erp.pageLabel, 'page label').toHaveText(`Page 1 of ${pagesFor(count)}`);
  return count;
}

/** The headers shown include the given columns. */
async function expectHeaders(erp: ErpDataPage, columns: string[]): Promise<void> {
  const headers = await erp.headers();
  for (const c of columns) expect.soft(headers, `header "${headerOf(c)}"`).toContain(headerOf(c));
}

/** Every value of `column` (in `rows`) exists in `targetTable`.`targetColumn`. */
async function expectReferencesExist(rows: Row[], column: string, targetTable: TableName, targetColumn: string): Promise<void> {
  const targets = new Set(((await snapshot()).tables[targetTable] ?? []).map((r) => String(r[targetColumn])));
  const orphans = rows.filter((r) => r[column] != null && !targets.has(String(r[column]))).map((r) => r[column]);
  expect(orphans, `every ${column} exists in ${targetTable}`).toEqual([]);
}

test.describe('ERP Data - Records view', () => {
  test('TC-ERP-014 - Companies view layout', async ({ erpData }) => {
    const count = await openAndCheckCounts(erpData, 'companies');
    await expect(erpData.back).toHaveText(/Back to ERP Data/);
    await expect(erpData.subtitle).toHaveText(PANEL_TEXT.recordsAcrossCompanies);
    await expect(erpData.addRecord).toHaveText(/Add record/);
    await expect(erpData.search).toHaveAttribute('placeholder', PANEL_TEXT.searchPlaceholder);
    await expect(erpData.prev).toBeVisible();
    await expect(erpData.next).toBeVisible();
    await expect(erpData.grid).toBeVisible();
    await expect(erpData.rows).toHaveCount(Math.min(count, 25));
  });

  test('TC-ERP-015 - Companies columns', async ({ erpData }) => {
    await openAndCheckCounts(erpData, 'companies');
    const info = await tableInfo('companies');
    const headers = await erpData.headers();
    expect(headers, 'one header per column').toEqual(info.columns.map((c) => headerOf(c.name)));
    await expectHeaders(erpData, ['company_id', 'name', 'industry', 'country', 'city', 'currency', 'fiscal_year_start', 'erp_system', 'legacy_system']);
    expect(headers.filter((h) => /^(_id|__v)$/.test(h)), 'no internal fields').toEqual([]);

    const last = erpData.grid.locator('thead th').last();
    await last.scrollIntoViewIfNeeded();
    await expect(last, 'last header readable after scrolling').toBeInViewport();
  });

  test('TC-ERP-016 - Horizontal scroll of wide tables', async ({ page, erpData }) => {
    await page.setViewportSize({ width: 1366, height: 900 });
    await openAndCheckCounts(erpData, 'companies');
    const wrap = erpData.grid.locator('xpath=..');
    const scroll = await wrap.evaluate((el) => ({ sw: el.scrollWidth, cw: el.clientWidth, ox: getComputedStyle(el).overflowX }));
    expect(scroll.sw, 'table is wider than its card (more columns exist)').toBeGreaterThan(scroll.cw);
    expect(['auto', 'scroll'], 'table scrolls inside its card').toContain(scroll.ox);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 'page itself does not scroll sideways').toBeLessThanOrEqual(1);

    await wrap.evaluate((el) => (el.scrollLeft = el.scrollWidth));
    await expect(erpData.grid.locator('thead th').last(), 'last column fully visible').toBeInViewport({ ratio: 1 });
    const aligned = await erpData.grid.evaluate((t) => {
      const th = [...t.querySelectorAll('thead th')].map((e) => Math.round(e.getBoundingClientRect().x));
      const td = [...(t.querySelector('tbody tr')?.children ?? [])].map((e) => Math.round(e.getBoundingClientRect().x));
      return th.every((x, i) => Math.abs(x - (td[i] ?? x)) <= 1);
    });
    expect(aligned, 'headers stay aligned with values').toBe(true);
  });

  test('TC-ERP-017 - Displayed values match the database', async ({ erpData }) => {
    await openAndCheckCounts(erpData, 'companies');
    const rowsShown = await erpData.readRows();
    const companies = (await snapshot()).tables.companies;
    for (const id of ['C001', 'C002', 'C003']) {
      const db = companies.find((c) => c.company_id === id);
      const ui = rowsShown.find((r) => r['company id'] === id);
      expect(db && ui, `${id} in the database and on page 1`).toBeTruthy();
      for (const [col, value] of Object.entries(db!)) {
        if (!(headerOf(col) in ui!)) continue;
        expect.soft(ui![headerOf(col)], `${id} ${col}`).toBe(cellText(value));
      }
      expect(Object.values(ui!).join(' '), `${id}: no 'undefined' or 'null'`).not.toMatch(PANEL_TEXT.brokenValue);
    }
    const acme = rowsShown.find((r) => r['company id'] === 'C001')!;
    for (const [col, value] of Object.entries(SAMPLE_COMPANIES.acme)) expect.soft(acme[headerOf(col)], `C001 ${col} (sheet)`).toBe(value);
    observe('Database values read through GET /api/data/snapshot (the server copy of MongoDB).');
  });

  test('TC-ERP-018 - Default sort order', async ({ erpData }) => {
    const count = await openAndCheckCounts(erpData, 'companies');
    const readIds = async () => {
      const ids = await idsOnPage(erpData);
      if (count > 25) {
        await erpData.next.click();
        await expect(erpData.pageLabel).toContainText('Page 2 of');
        ids.push(...(await idsOnPage(erpData)));
      }
      return ids;
    };
    const first = await readIds();
    expect(first, 'sorted by company id ascending').toEqual([...first].sort());
    await erpData.reload();
    await erpData.waitForCards();
    await erpData.openCollection('Companies');
    expect(await readIds(), 'same order after refresh').toEqual(first);
  });

  test('TC-ERP-019 - Back to ERP Data', async ({ erpData }) => {
    await openAndCheckCounts(erpData, 'companies');
    await erpData.goBack();
    await expect(erpData.cardGrid).toBeVisible();
    await expect(erpData.cards).toHaveCount(11);
    expect(await erpData.cardCount('Companies'), 'counts shown').toBeGreaterThan(0);
  });

  test('TC-ERP-020 - Browser Back from a collection', async ({ page, erpData }) => {
    await erpData.openAsAdmin(PANEL_PATHS.dashboard);
    await erpData.navItem(PANELS[0]).click();
    await erpData.waitForCards();
    await erpData.openCollection('Companies');

    await page.goBack();
    await erpData.waitForApp();
    await expect(erpData.cardGrid, 'back to the ERP Data card grid').toBeVisible({ timeout: 15_000 });
    expect(new URL(page.url()).hash, 'still on ERP Data, not the previous sidebar panel').toBe('#admin-database');
  });

  test('TC-ERP-021 - Refresh while on page 2 of a collection', async ({ erpData, pageErrors }) => {
    const count = await openAndCheckCounts(erpData, 'companies');
    test.skip(count <= 25, 'Companies has only one page');
    await erpData.next.click();
    await expect(erpData.pageLabel).toContainText('Page 2 of');

    await erpData.reload();
    await expect(erpData.cardGrid.or(erpData.grid), 'Companies or the card grid shown').toBeVisible({ timeout: 30_000 });
    await expect(erpData.errorToasts, 'no error').toHaveCount(0);
    expect(pageErrors).toEqual([]);
    observe(`After refresh the page shows ${(await erpData.cardGrid.isVisible()) ? 'the card grid' : 'the Companies records'} (the open collection is not in the URL).`);
  });
});

test.describe('ERP Data - Records view (each collection)', () => {
  test('TC-ERP-022 - Open ERP Modules: count, pages and columns', async ({ erpData }) => {
    await openAndCheckCounts(erpData, 'erp_modules');
    await expectHeaders(erpData, ['company_id']);
    await expectReferencesExist((await snapshot()).tables.erp_modules, 'company_id', 'companies', 'company_id');
  });

  test('TC-ERP-023 - Open Chart of Accounts: count, pages and columns', async ({ erpData }) => {
    await openAndCheckCounts(erpData, 'chart_of_accounts');
    const info = await tableInfo('chart_of_accounts');
    const code = findColumn(info, /account_(code|number|no)/, /code|number/);
    const name = findColumn(info, /account_name/, /name/);
    const type = findColumn(info, /account_type/, /type/);
    await expectHeaders(erpData, [code, name, type, 'company_id']);
    const types = new Set((await snapshot()).tables.chart_of_accounts.map((r) => String(r[type])));
    expect([...types].filter((t) => !['Asset', 'Liability', 'Equity', 'Income', 'Expense'].includes(t)), 'valid account types').toEqual([]);
  });

  test('TC-ERP-024 - Open Business Partners: count, pages and columns', async ({ erpData }) => {
    await openAndCheckCounts(erpData, 'partners');
    const info = await tableInfo('partners');
    const type = findColumn(info, /partner_type/, /type/);
    await expectHeaders(erpData, [type, 'company_id']);
    const rows = (await snapshot()).tables.partners;
    expect(new Set(rows.map((r) => String(r[type]))), 'Customer and Vendor').toEqual(new Set(['Customer', 'Vendor']));
    expect(rows.filter((r) => !r.company_id).length, 'company id on every row').toBe(0);
  });

  test('TC-ERP-025 - Open Items: count, pages and columns', async ({ erpData }) => {
    await openAndCheckCounts(erpData, 'items');
    const info = await tableInfo('items');
    await expectHeaders(erpData, ['company_id']);
    const code = findColumn(info, /item_code/, /sku/, /code/);
    const rows = (await snapshot()).tables.items;
    expect(rows.filter((r) => !r.company_id).length, 'company id on every row').toBe(0);
    const keys = rows.map((r) => `${r.company_id}|${r[code]}`);
    expect(keys.length - new Set(keys).size, 'item codes unique within a company').toBe(0);
  });

  test('TC-ERP-026 - Open Invoices & Bills: count, pages and columns', async ({ erpData }) => {
    await openAndCheckCounts(erpData, 'documents');
    const info = await tableInfo('documents');
    const docType = findColumn(info, /doc_type/, /type/);
    const columns = [
      docType,
      findColumn(info, /partner/),
      findColumn(info, /total|amount/),
      findColumn(info, /issue_date|doc_date|invoice_date|date/),
      findColumn(info, /due_date/),
      findColumn(info, /status/),
    ];
    await expectHeaders(erpData, columns);
    // The sheet also expects a currency per invoice / bill.
    const currency = maybeColumn(info, /currency/);
    expect.soft(currency, `Invoices & Bills show a currency (columns: ${info.columns.map((c) => c.name).join(', ')})`).toBeTruthy();
    if (currency) await expectHeaders(erpData, [currency]);
    const types = new Set((await snapshot()).tables.documents.map((r) => String(r[docType])));
    expect(types, 'each row is an Invoice (AR) or a Bill (AP)').toEqual(new Set(['Invoice', 'Bill']));
  });

  test('TC-ERP-027 - Open Payments: count, pages and columns', async ({ erpData }) => {
    await openAndCheckCounts(erpData, 'payments');
    const info = await tableInfo('payments');
    const fk = info.foreignKeys.find((f) => f.table === 'documents');
    expect(fk, 'payments reference Invoices & Bills').toBeTruthy();
    await expectHeaders(erpData, [fk!.column, findColumn(info, /amount/), findColumn(info, /date/)]);
    await expectReferencesExist((await snapshot()).tables.payments, fk!.column, 'documents', fk!.refColumn);
  });

  test('TC-ERP-028 - Open Journal Entries: count, pages and columns', async ({ erpData }) => {
    await openAndCheckCounts(erpData, 'journal_entries');
    const info = await tableInfo('journal_entries');
    const fk = info.foreignKeys.find((f) => f.table === 'chart_of_accounts');
    expect(fk, 'journal entries reference Chart of Accounts').toBeTruthy();
    await expectHeaders(erpData, [fk!.column, findColumn(info, /debit/), findColumn(info, /credit/)]);
    await expectReferencesExist((await snapshot()).tables.journal_entries, fk!.column, 'chart_of_accounts', fk!.refColumn);
  });

  test('TC-ERP-029 - Open Financial Statements: count, pages and columns', async ({ erpData }) => {
    await openAndCheckCounts(erpData, 'financial_statements');
    const info = await tableInfo('financial_statements');
    const currency = maybeColumn(info, /currency/) ?? info.foreignKeys.find((f) => f.table === 'fx_rates')?.column;
    expect(currency, 'currency / exchange rate reference column').toBeTruthy();
    await expectHeaders(erpData, ['company_id', currency!]);
  });

  test('TC-ERP-030 - Open Budgets: count, pages and columns', async ({ erpData }) => {
    await openAndCheckCounts(erpData, 'budgets');
    const info = await tableInfo('budgets');
    const amount = findColumn(info, /budget_amount|amount/, /budget/);
    await expectHeaders(erpData, ['company_id', amount]);
    const notNumbers = (await snapshot()).tables.budgets.filter((r) => typeof r[amount] !== 'number');
    expect(notNumbers.length, 'numeric budget amounts').toBe(0);
  });

  test('TC-ERP-031 - Open Exchange Rates: global reference data', async ({ erpData }) => {
    const count = await openAndCheckCounts(erpData, 'fx_rates');
    await expect(erpData.pageLabel).toHaveText(`Page 1 of ${pagesFor(count)}`);
    if (count <= 25) {
      await expect(erpData.prev).toBeDisabled();
      await expect(erpData.next).toBeDisabled();
    }
    await expect(erpData.subtitle).toHaveText(PANEL_TEXT.fxSubtitle);
    const info = await tableInfo('fx_rates');
    const currency = findColumn(info, /currency|code/);
    await expectHeaders(erpData, [currency, findColumn(info, /rate/)]);
    expect(await erpData.headers(), 'no company column').not.toContain('company id');
    const snap = await snapshot();
    const rates = new Set(snap.tables.fx_rates.map((r) => String(r[currency])));
    const used = [...new Set(snap.tables.companies.map((c) => String(c.currency)))];
    expect(used.filter((c) => !rates.has(c)), 'every company currency has a rate').toEqual([]);
  });
});
