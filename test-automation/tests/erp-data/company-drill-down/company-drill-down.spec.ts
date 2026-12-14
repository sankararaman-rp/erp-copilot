import { test, expect, observe } from '../../admin-common/support/fixtures';
import { snapshot, tableInfo, validRecord, type Row } from '../../admin-common/support/panels-api';
import { COLLECTIONS, PANEL_TEXT, PANEL_TIMEOUTS, SAMPLE_COMPANIES, recordsLabel, type TableName } from '../../admin-common/support/panels-config';
import type { ErpDataPage } from '../../admin-common/support/panels.page';

/**
 * ERP Data > Companies > Open (a company's own view).
 * The company view lists every other collection with a count of THIS company's records
 * (WHERE company_id = ?), except Exchange Rates, which is global. Opening a section shows only the
 * company's records; Add record there pre-fills company id (read only) and scopes the dropdowns.
 * Back goes: section -> company view -> Companies list. Expected counts come from the snapshot.
 */

const { acme } = SAMPLE_COMPANIES;
const SECTIONS = COLLECTIONS.filter((c) => c.table !== 'companies');

/** Records of `table` that belong to `companyId` in the snapshot (fx_rates: all of them). */
function ofCompany(tables: Record<string, Row[]>, table: TableName, companyId: string): Row[] {
  const rows = tables[table] ?? [];
  return table === 'fx_rates' ? rows : rows.filter((r) => String(r.company_id) === companyId);
}

async function openSection(erp: ErpDataPage, label: string): Promise<void> {
  await erp.companyCard(label).click();
  await erp.waitForRecords(label);
}

test.describe('ERP Data - Company drill-down', () => {
  test('TC-ERP-061 - Open a company to see only its records', async ({ erpData }) => {
    const { tables } = await snapshot();
    await erpData.open();
    await erpData.openCompany(acme.company_id);

    await expect(erpData.companyHeading()).toHaveText(acme.name);
    await expect(erpData.companyCards, 'one card per linked collection').toHaveCount(SECTIONS.length);
    for (const c of SECTIONS) {
      expect.soft(await erpData.companyCardCount(c.label), `${c.label} count for ${acme.company_id}`).toBe(ofCompany(tables, c.table, acme.company_id).length);
    }
  });

  test('TC-ERP-062 - No records from other companies appear', async ({ erpData }) => {
    test.setTimeout(400_000);
    await erpData.open();
    await erpData.openCompany(acme.company_id);
    for (const c of SECTIONS.filter((s) => s.table !== 'fx_rates')) {
      await openSection(erpData, c.label);
      const rows = await erpData.readAllPages();
      const others = rows.filter((r) => r['company id'] !== acme.company_id).map((r) => Object.values(r)[0]);
      expect.soft(others, `${c.label}: only ${acme.company_id} records`).toEqual([]);
      await erpData.goBack();
      await expect(erpData.companySections).toBeVisible();
    }
  });

  test('TC-ERP-063 - Per-company counts add up to the global count', async ({ erpData }) => {
    const { tables } = await snapshot();
    const linked: TableName[] = ['erp_modules', 'chart_of_accounts', 'partners', 'items', 'budgets', 'financial_statements'];
    const companies = tables.companies.map((c) => String(c.company_id));
    await erpData.open();
    for (const table of linked) {
      const label = COLLECTIONS.find((c) => c.table === table)!.label;
      const perCompany = companies.reduce((sum, id) => sum + ofCompany(tables, table, id).length, 0);
      expect.soft(perCompany, `${label}: sum per company = all records`).toBe(tables[table].length);
      expect.soft(await erpData.cardCount(label), `${label}: card total`).toBe(perCompany);
    }
    await erpData.openCompany(acme.company_id);
    for (const table of linked) {
      const label = COLLECTIONS.find((c) => c.table === table)!.label;
      expect.soft(await erpData.companyCardCount(label), `${label}: company view count`).toBe(ofCompany(tables, table, acme.company_id).length);
    }
    observe('Per-company aggregation computed from GET /api/data/snapshot instead of a MongoDB aggregate.');
  });

  test('TC-ERP-064 - Company with no records', async ({ erpData, records }) => {
    const company = await records.create('companies', { name: `PW QA Test Industries ${Date.now()}` });
    const id = String(company.company_id);
    const fxCount = (await snapshot()).tables.fx_rates.length;
    await erpData.open();
    await erpData.openCompany(id);
    for (const c of SECTIONS) {
      expect.soft(await erpData.companyCardCount(c.label), `${c.label}`).toBe(c.table === 'fx_rates' ? fxCount : 0);
    }
    await openSection(erpData, 'ERP Modules');
    await expect(erpData.rowCount).toHaveText('0 records');
    await expect(erpData.empty).toHaveText(PANEL_TEXT.noRecords);
    await expect(erpData.errorToasts).toHaveCount(0);
  });

  test('TC-ERP-065 - Back from company view', async ({ erpData }) => {
    await erpData.open();
    await erpData.openCollection('Companies');
    await erpData.openCompany(acme.company_id);
    await erpData.goBack();
    await expect(erpData.tableName, 'back on the Companies list').toHaveText('Companies');
    await expect(erpData.grid).toBeVisible();
    const kept = (await erpData.search.inputValue()) === acme.company_id;
    if (!kept) observe('Back from a company view returns to the Companies list with the search cleared and page 1.');
  });

  test('TC-ERP-066 - Indirectly linked data in company view', async ({ erpData }) => {
    const { tables } = await snapshot();
    const payInfo = await tableInfo('payments');
    const jeInfo = await tableInfo('journal_entries');
    const payFk = payInfo.foreignKeys.find((f) => f.table === 'documents')!;
    const jeFk = jeInfo.foreignKeys.find((f) => f.table === 'chart_of_accounts')!;
    expect(payFk && jeFk, 'payments -> documents and journal entries -> accounts links exist').toBeTruthy();

    await erpData.open();
    await erpData.openCompany(acme.company_id);

    // Payments: only for this company's invoices / bills
    await openSection(erpData, 'Payments');
    const payments = await erpData.readAllPages();
    const docCompany = new Map(tables.documents.map((d) => [String(d[payFk.refColumn]), String(d.company_id)]));
    const foreignPayments = payments.filter((p) => docCompany.get(p[payFk.column.replace(/_/g, ' ')]) !== acme.company_id);
    expect(foreignPayments.map((p) => Object.values(p)[0]), "payments only for C001's invoices/bills").toEqual([]);
    expect(payments.length).toBe(ofCompany(tables, 'payments', acme.company_id).length);
    await erpData.goBack();

    // Journal entries: only for this company's accounts
    await openSection(erpData, 'Journal Entries');
    const entries = await erpData.readAllPages();
    const accCompany = new Map(tables.chart_of_accounts.map((a) => [String(a[jeFk.refColumn]), String(a.company_id)]));
    const foreignEntries = entries.filter((e) => accCompany.get(e[jeFk.column.replace(/_/g, ' ')]) !== acme.company_id);
    expect(foreignEntries.map((e) => Object.values(e)[0]), "journal entries only for C001's accounts").toEqual([]);
  });

  test('TC-ERP-067 - Exchange Rates in company view', async ({ erpData, pageErrors }) => {
    const fxCount = (await snapshot()).tables.fx_rates.length;
    await erpData.open();
    await erpData.openCompany('C003');
    expect(await erpData.companyCardCount('Exchange Rates'), 'global rates shown').toBe(fxCount);
    await openSection(erpData, 'Exchange Rates');
    await expect(erpData.rowCount).toHaveText(recordsLabel(fxCount));
    await expect(erpData.subtitle).toHaveText(PANEL_TEXT.fxSubtitle);
    await expect(erpData.errorToasts).toHaveCount(0);
    expect(pageErrors).toEqual([]);
  });

  test('TC-ERP-068 - Add record from a company view', async ({ erpData, records }) => {
    const table: TableName = 'budgets';
    const pk = (await tableInfo(table)).primaryKey;
    const before = ofCompany((await snapshot()).tables, table, acme.company_id).length;
    const record = await validRecord(table, { company_id: acme.company_id }, (r) => r.company_id === acme.company_id);

    await erpData.open();
    await erpData.openCompany(acme.company_id);
    await openSection(erpData, 'Budgets');
    await erpData.openAddRecord();
    const companyField = erpData.form.field('company_id');
    await expect(companyField, 'company id prefilled').toHaveValue(acme.company_id);
    expect(await companyField.evaluate((el) => (el as HTMLInputElement).readOnly || (el as HTMLInputElement).disabled), 'company id locked').toBe(true);

    records.track(table, String(record[pk]));
    await erpData.form.fill(record);
    const res = await erpData.form.submit();
    expect(res.status(), `saved: ${await res.text()}`).toBeLessThan(300);
    await expect(erpData.toast(PANEL_TEXT.recordSaved)).toBeVisible({ timeout: PANEL_TIMEOUTS.server });

    const saved = (await snapshot()).tables[table].find((r) => String(r[pk]) === String(record[pk]));
    expect(saved?.company_id, 'linked to C001').toBe(acme.company_id);
    await expect(erpData.rowCount, 'appears in the company view').toHaveText(recordsLabel(before + 1), { timeout: PANEL_TIMEOUTS.ui });
  });
});
