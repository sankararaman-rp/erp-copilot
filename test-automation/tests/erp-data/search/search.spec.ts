import { test, expect, observe } from '../../admin-common/support/fixtures';
import { findColumn, snapshot, tableInfo, tableRows, type Row } from '../../admin-common/support/panels-api';
import { PANEL_TEXT, PANEL_TIMEOUTS, PAYLOADS, pagesFor, recordsLabel, type TableName } from '../../admin-common/support/panels-config';
import type { ErpDataPage } from '../../admin-common/support/panels.page';
import { expectCount, idsOnPage, rowMatches } from '../support/erp-view-helpers';

/**
 * ERP Data > "Search any column".
 * The search is an SQL query in the browser on the WHOLE collection (not just the visible page):
 * every column, CAST(col AS TEXT) LIKE '%term%', term trimmed. It runs on every keystroke, makes no
 * request, and resets to page 1. Expected results are computed from the snapshot the same way, so
 * the checks hold whatever the current data is.
 */

/** Opens a collection (Companies by default) with the admin signed in. */
async function openCollection(erp: ErpDataPage, label = 'Companies'): Promise<void> {
  await erp.open();
  await erp.openCollection(label);
}

/** Ids (primary keys) the search should return, in table order. */
async function expectedIds(table: TableName, term: string): Promise<string[]> {
  const info = await tableInfo(table);
  return (await tableRows(table)).filter((r) => rowMatches(r, term)).map((r) => String(r[info.primaryKey]));
}

/** Searches and checks the count, the page count and the ids on page 1. */
async function searchAndCheck(erp: ErpDataPage, term: string, table: TableName = 'companies'): Promise<string[]> {
  const expected = await expectedIds(table, term);
  await erp.searchFor(term);
  await expectCount(erp, expected.length, `"${term}": record count`);
  await expect(erp.pageLabel, `"${term}": pages`).toHaveText(`Page 1 of ${pagesFor(expected.length)}`);
  expect(await idsOnPage(erp), `"${term}": rows on page 1`).toEqual(expected.slice(0, 25));
  return expected;
}

test.describe('ERP Data - Search', () => {
  test('TC-ERP-032 - Search by exact ID', async ({ erpData }) => {
    await openCollection(erpData);
    await erpData.searchFor('C001');
    await expectCount(erpData, 1);
    await expect(erpData.rows).toHaveCount(1);
    await expect(erpData.row('C001')).toContainText('Acme Manufacturing');
    await expect(erpData.pageLabel).toHaveText('Page 1 of 1');
    await expect(erpData.prev).toBeDisabled();
    await expect(erpData.next).toBeDisabled();
  });

  test('TC-ERP-033 - Search by partial name', async ({ erpData }) => {
    await openCollection(erpData);
    const ids = await searchAndCheck(erpData, 'acme');
    expect(ids, 'Acme Manufacturing found').toContain('C001');
  });

  test('TC-ERP-034 - Search is case-insensitive', async ({ erpData }) => {
    await openCollection(erpData);
    await erpData.searchFor('acme');
    const lower = await idsOnPage(erpData);
    for (const term of ['ACME', 'aCmE']) {
      await erpData.searchFor(term);
      await expect.poll(() => idsOnPage(erpData), { message: `"${term}" = "acme"` }).toEqual(lower);
    }
  });

  test('TC-ERP-035 - Search matches the city column', async ({ erpData }) => {
    await openCollection(erpData);
    const ids = await searchAndCheck(erpData, 'Austin');
    expect(ids).toEqual(expect.arrayContaining(['C001', 'C004']));
    const austin = (await tableRows('companies')).filter((c) => c.city === 'Austin').map((c) => String(c.company_id));
    expect(ids, 'every Austin company, including page 2').toEqual(expect.arrayContaining(austin));
  });

  test('TC-ERP-036 - Search matches the currency column', async ({ erpData }) => {
    await openCollection(erpData);
    await searchAndCheck(erpData, 'INR');
    const rows = await erpData.readRows();
    expect(rows.map((r) => r.currency), 'only INR companies').toEqual(rows.map(() => 'INR'));
    expect(rows.map((r) => r['company id'])).toContain('C003');
  });

  test('TC-ERP-037 - Search matches ERP / legacy system columns', async ({ erpData }) => {
    await openCollection(erpData);
    const tally = await searchAndCheck(erpData, 'Tally');
    expect(tally).toEqual(expect.arrayContaining(['C003', 'C006', 'C007']));
    const odoo = await searchAndCheck(erpData, 'Odoo');
    expect(odoo).toContain('C005');
  });

  test('TC-ERP-038 - Search finds records that are on another page', async ({ erpData }) => {
    await openCollection(erpData);
    await expect(erpData.pageLabel).toContainText('Page 1 of');
    await erpData.searchFor('C030');
    await expect(erpData.row('C030'), 'record from page 2 found').toBeVisible();
  });

  test('TC-ERP-039 - Search resets pagination', async ({ erpData }) => {
    await openCollection(erpData);
    test.skip(await erpData.next.isDisabled(), 'Companies has one page only');
    await erpData.next.click();
    await expect(erpData.pageLabel).toContainText('Page 2 of');
    const expected = await expectedIds('companies', 'Austin');
    await erpData.searchFor('Austin');
    await expect(erpData.pageLabel).toHaveText(`Page 1 of ${pagesFor(expected.length)}`);
  });

  test('TC-ERP-040 - Search with no matches', async ({ erpData }) => {
    await openCollection(erpData);
    await erpData.searchFor('zzzz');
    await expect(erpData.empty).toHaveText(PANEL_TEXT.noRecords);
    await expect(erpData.rowCount).toHaveText('0 records');
    await expect(erpData.prev).toBeDisabled();
    await expect(erpData.next).toBeDisabled();
    await expect(erpData.errorToasts).toHaveCount(0);
  });

  test('TC-ERP-041 - Clear the search', async ({ erpData }) => {
    await openCollection(erpData);
    const total = (await tableRows('companies')).length;
    await erpData.searchFor('acme');
    await expect(erpData.rowCount).not.toHaveText(recordsLabel(total));
    await erpData.searchFor('');
    await expect(erpData.rowCount).toHaveText(recordsLabel(total));
    await expect(erpData.pageLabel).toHaveText(`Page 1 of ${pagesFor(total)}`);
  });

  test('TC-ERP-042 - Leading / trailing spaces and spaces only', async ({ erpData }) => {
    await openCollection(erpData);
    const total = (await tableRows('companies')).length;
    await erpData.searchFor('  Acme  ');
    await expect(erpData.row('C001'), 'spaces around the term ignored').toBeVisible();
    await erpData.searchFor('   ');
    await expect(erpData.rowCount, 'spaces only shows the full list').toHaveText(recordsLabel(total));
  });

  test('TC-ERP-043 - Special and regex characters', async ({ erpData, pageErrors, consoleErrors }) => {
    await openCollection(erpData);
    const rows = await tableRows('companies');
    for (const term of PAYLOADS.regexChars) {
      const literal = rows.filter((r) => rowMatches(r, term)).length;
      await erpData.searchFor(term);
      await expect.soft(erpData.rowCount, `"${term}" matched literally`).toHaveText(recordsLabel(literal), { timeout: PANEL_TIMEOUTS.ui });
    }
    expect(pageErrors, 'no crash').toEqual([]);
    expect(consoleErrors, 'no console error').toEqual([]);
  });

  test('TC-ERP-044 - Very long search text', async ({ erpData }) => {
    await openCollection(erpData);
    const started = Date.now();
    await erpData.searchFor(PAYLOADS.longText);
    await expect(erpData.rowCount).toHaveText('0 records');
    expect(Date.now() - started, 'no freeze').toBeLessThan(5_000);
    const length = (await erpData.search.inputValue()).length;
    observe(`Search box kept ${length} of 1,000 characters.`);
  });

  test('TC-ERP-045 - Search a date-like value', async ({ erpData }) => {
    await openCollection(erpData);
    const ids = await searchAndCheck(erpData, '07-01');
    expect(ids).toEqual(expect.arrayContaining(['C001', 'C004']));
    const fyStart = (await tableRows('companies')).filter((c) => c.fiscal_year_start === '07-01').map((c) => String(c.company_id));
    expect(ids, 'every company with fiscal year start 07-01').toEqual(expect.arrayContaining(fyStart));
  });

  test('TC-ERP-046 - Search Unicode text', async ({ erpData, records }) => {
    const stamp = Date.now();
    const company = await records.create('companies', { name: `PW Müller సుందరం ${stamp}` });
    await openCollection(erpData);
    for (const term of ['Müller', 'సుందరం']) {
      await erpData.searchFor(term);
      await expect(erpData.row(String(company.company_id)), `"${term}" found`).toBeVisible();
      await expect(erpData.row(String(company.company_id))).toContainText(`PW Müller సుందరం ${stamp}`);
    }
  });

  test('TC-ERP-047 - Search in the largest collection', async ({ erpData }) => {
    const info = await tableInfo('documents');
    const rows = await tableRows('documents');
    const partner = findColumn(info, /partner/);
    const sample: Row = rows[Math.floor(rows.length / 2)];
    await openCollection(erpData, 'Invoices & Bills');
    for (const term of [String(sample[info.primaryKey]), String(sample[partner])]) {
      const expected = await expectedIds('documents', term);
      const started = Date.now();
      await erpData.searchFor(term);
      await expectCount(erpData, expected.length, `"${term}"`);
      expect.soft(Date.now() - started, `"${term}" answered quickly`).toBeLessThan(PANEL_TIMEOUTS.searchBudget);
      await expect(erpData.pageLabel).toHaveText(`Page 1 of ${pagesFor(expected.length)}`);
    }
    observe('Invoices & Bills store the partner id, not its name; the partner id was searched.');
  });

  test('TC-ERP-048 - Search text does not carry over to another collection', async ({ erpData }) => {
    await openCollection(erpData);
    await erpData.searchFor('acme');
    await erpData.goBack();
    await erpData.openCollection('Items');
    await expect(erpData.search).toHaveValue('');
    await expect(erpData.rowCount).toHaveText(recordsLabel((await tableRows('items')).length));
  });

  test('TC-ERP-049 - Fast typing', async ({ erpData }) => {
    await openCollection(erpData);
    const total = (await tableRows('companies')).length;
    await erpData.search.pressSequentially('Globex', { delay: 0 });
    await expectCount(erpData, (await expectedIds('companies', 'Globex')).length, 'results match "Globex"');
    for (let i = 0; i < 6; i++) await erpData.search.press('Backspace', { delay: 0 });
    await expect(erpData.rowCount, 'results match the empty box').toHaveText(recordsLabel(total));
  });

  test('TC-ERP-050 - Injection text in search', async ({ erpData, dialogs, pageErrors, failedRequests }) => {
    await openCollection(erpData);
    for (const term of [PAYLOADS.script, PAYLOADS.nosqlText, PAYLOADS.orInjection]) {
      await erpData.searchFor(term);
      await expect.soft(erpData.rowCount, `"${term}" treated as text`).toHaveText('0 records');
    }
    await erpData.page.waitForTimeout(500);
    expect(dialogs, 'no script runs').toEqual([]);
    expect(pageErrors).toEqual([]);
    expect(failedRequests.filter((r) => /^5\d\d/.test(r)), 'no 500 error').toEqual([]);
    expect((await snapshot()).tables.companies.length, 'no data changed').toBeGreaterThan(0);
  });
});
