import { test, expect, observe } from '../../admin-common/support/fixtures';
import { serverCounts, snapshot, tableInfo, tableRows } from '../../admin-common/support/panels-api';
import { COLLECTIONS, PAGE_SIZE, pagesFor, recordsLabel, collection, type TableName } from '../../admin-common/support/panels-config';
import type { ErpDataPage } from '../../admin-common/support/panels.page';
import { idsOnPage, recordAllRequests } from '../support/erp-view-helpers';

/**
 * ERP Data > Previous / "Page X of N" / Next.
 * Paging is done in the browser (SQL LIMIT 25 OFFSET page*25): no request is sent. N is the record
 * count / 25 rounded up (1 when empty). Expected counts come from the server, not from the sheet's
 * sample numbers, so the checks hold whatever records exist.
 */

async function openCompanies(erp: ErpDataPage): Promise<number> {
  const count = (await tableRows('companies')).length;
  await erp.open();
  await erp.openCollection('Companies');
  return count;
}

test.describe('ERP Data - Pagination', () => {
  test('TC-ERP-051 - Initial pagination state', async ({ erpData }) => {
    const count = await openCompanies(erpData);
    await expect(erpData.pageLabel).toHaveText(`Page 1 of ${pagesFor(count)}`);
    await expect(erpData.prev).toBeDisabled();
    if (count > PAGE_SIZE) await expect(erpData.next).toBeEnabled();
  });

  test('TC-ERP-052 - Next page', async ({ erpData }) => {
    const count = await openCompanies(erpData);
    test.skip(count <= PAGE_SIZE, 'Companies has one page only');
    const pages = pagesFor(count);
    await erpData.next.click();
    await expect(erpData.pageLabel).toHaveText(`Page 2 of ${pages}`);
    if (pages === 2) {
      await expect(erpData.rows, 'the remaining records').toHaveCount(count - PAGE_SIZE);
      await expect(erpData.next).toBeDisabled();
      const ids = (await tableRows('companies')).map((c) => String(c.company_id));
      expect(await idsOnPage(erpData), 'remaining records up to the last one').toEqual(ids.slice(PAGE_SIZE));
    }
    await expect(erpData.prev).toBeEnabled();
  });

  test('TC-ERP-053 - Previous page', async ({ erpData }) => {
    const count = await openCompanies(erpData);
    test.skip(count <= PAGE_SIZE, 'Companies has one page only');
    const first = await idsOnPage(erpData);
    await erpData.next.click();
    await expect(erpData.pageLabel).toContainText('Page 2 of');
    await erpData.prev.click();
    await expect(erpData.pageLabel).toHaveText(`Page 1 of ${pagesFor(count)}`);
    expect(await idsOnPage(erpData), 'same rows as the first load').toEqual(first);
  });

  test('TC-ERP-054 - Page size and completeness', async ({ erpData }) => {
    const count = await openCompanies(erpData);
    await expect(erpData.rows, 'page 1 = page size').toHaveCount(Math.min(count, PAGE_SIZE));
    const all = await erpData.readAllPages();
    const ids = all.map((r) => r['company id']);
    expect(ids.length, 'all pages together = record count').toBe(count);
    expect(new Set(ids).size, 'each id exactly once').toBe(count);
    expect(new Set(ids), 'every company id').toEqual(new Set((await tableRows('companies')).map((c) => String(c.company_id))));
  });

  test('TC-ERP-055 - Page count for every collection', async ({ erpData }) => {
    test.setTimeout(240_000);
    const counts = await serverCounts();
    await erpData.open();
    for (const c of COLLECTIONS) {
      await erpData.openCollection(c.label);
      await expect.soft(erpData.pageLabel, `${c.label}: ${counts[c.table]} records`).toHaveText(`Page 1 of ${pagesFor(counts[c.table])}`);
      await erpData.goBack();
      await expect(erpData.cardGrid).toBeVisible();
    }
  });

  test('TC-ERP-056 - Rapid clicks on Next', async ({ erpData }) => {
    const count = await openCompanies(erpData);
    const pages = pagesFor(count);
    for (let i = 0; i < 5; i++) await erpData.next.click({ force: true, timeout: 2_000 }).catch(() => undefined);
    await expect(erpData.pageLabel, 'stops at the last page').toHaveText(`Page ${pages} of ${pages}`);
    await expect(erpData.rows.first(), 'never an empty page').toBeVisible();
    await expect(erpData.next).toBeDisabled();
  });

  test('TC-ERP-057 - Reach the last page of a large collection', async ({ erpData }) => {
    test.setTimeout(300_000);
    const count = (await serverCounts()).documents;
    await erpData.open();
    await erpData.openCollection('Invoices & Bills');
    const all = await erpData.readAllPages(pagesFor(count) + 1);
    await expect(erpData.next, 'Next disabled on the last page').toBeDisabled();
    await expect(erpData.pageLabel).toHaveText(`Page ${pagesFor(count)} of ${pagesFor(count)}`);
    expect(await erpData.rows.count(), 'last page shows the remaining rows').toBe(count - (pagesFor(count) - 1) * PAGE_SIZE);
    expect(all.length, 'total rows seen').toBe(count);
  });

  test('TC-ERP-058 - Disabled buttons do nothing', async ({ page, erpData, pageErrors }) => {
    await openCompanies(erpData);
    const before = await idsOnPage(erpData);
    const label = await erpData.pageLabel.innerText();
    const requests = recordAllRequests(page);
    await expect(erpData.prev).toBeDisabled();
    await erpData.prev.click({ force: true });
    await page.waitForTimeout(500);
    await expect(erpData.pageLabel, 'no page change').toHaveText(label);
    expect(await idsOnPage(erpData)).toEqual(before);
    // Only data requests count: the app also sends background calls (e.g. PUT /api/auth/me/chat-count)
    // that have nothing to do with the click.
    expect(requests.filter((r) => r.includes('/api/data/')), 'no data request sent').toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test('TC-ERP-059 - Record count wording', async ({ erpData }) => {
    await openCompanies(erpData);
    await erpData.searchFor('C001');
    await expect(erpData.rowCount).toHaveText('1 record');
    await erpData.searchFor('zzzz');
    await expect(erpData.rowCount).toHaveText('0 records');
  });

  test('TC-ERP-060 - Page count grows after adding records', async ({ erpData, records }) => {
    test.setTimeout(600_000);
    // The collection that needs the fewest new records to pass a multiple of the page size.
    const counts = await serverCounts();
    const candidates: TableName[] = ['companies', 'erp_modules', 'items', 'budgets', 'partners', 'chart_of_accounts'];
    const needed = (n: number) => PAGE_SIZE * pagesFor(n) - n + 1;
    const table = candidates.reduce((best, t) => (needed(counts[t]) < needed(counts[best]) ? t : best));
    const before = counts[table];
    const { label } = collection(table);
    const pk = (await tableInfo(table)).primaryKey;

    const created: string[] = [];
    for (let i = 0; i < needed(before); i++) created.push(String((await records.create(table))[pk]));
    observe(`Added ${created.length} ${label} records (${before} -> ${before + created.length}).`);

    await erpData.open();
    await erpData.openCollection(label);
    await expect(erpData.rowCount).toHaveText(recordsLabel(before + created.length));
    await expect(erpData.pageLabel, 'one more page').toHaveText(`Page 1 of ${pagesFor(before) + 1}`);
    const all = await erpData.readAllPages(pagesFor(before) + 2);
    const ids = new Set(all.map((r) => Object.values(r)[0]));
    expect(created.filter((id) => !ids.has(id)), 'new records reachable').toEqual([]);
    expect((await snapshot()).tables[table].length).toBe(before + created.length);
  });
});
