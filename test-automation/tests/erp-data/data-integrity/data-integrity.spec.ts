import { test, expect, observe } from '../../admin-common/support/fixtures';
import { parseSchema, restoreSampleData, snapshot, findColumn } from '../../admin-common/support/panels-api';
import { BASELINE_TOTAL, COLLECTIONS, SKIP_ERP_RESTORE } from '../../admin-common/support/panels-config';

/**
 * ERP Data > data integrity of the sample data.
 * MongoDB is read through GET /api/data/snapshot (every collection the app serves); the foreign keys
 * come from the snapshot's SQL schema, so every link the app knows about is checked.
 * TC-ERP-109 restores the sample data first (POST /api/admin/restore-db, affects every user of the
 * environment) unless SKIP_ERP_RESTORE=1 is set in .env.
 */

test.describe('Data integrity', () => {
  test('TC-ERP-107 - Every company currency has an exchange rate', async () => {
    const { tables, schema } = await snapshot();
    const fxInfo = parseSchema(schema).fx_rates;
    const fxCurrency = findColumn(fxInfo, /currency|code/);
    const rates = new Set(tables.fx_rates.map((r) => String(r[fxCurrency])));
    const used = [...new Set(tables.companies.map((c) => String(c.currency)))].sort();

    test.info().annotations.push({ type: 'data', description: `Company currencies: ${used.join(', ')}; rates: ${[...rates].join(', ')}` });
    expect(used.filter((c) => !rates.has(c)), 'company currencies without an exchange rate').toEqual([]);
  });

  test('TC-ERP-108 - No orphan records in sample data', async () => {
    const { tables, schema } = await snapshot();
    const info = parseSchema(schema);
    const orphans: string[] = [];

    for (const c of COLLECTIONS) {
      for (const fk of info[c.table]?.foreignKeys ?? []) {
        const targets = new Set((tables[fk.table] ?? []).map((r) => String(r[fk.refColumn])));
        for (const row of tables[c.table] ?? []) {
          const value = row[fk.column];
          if (value == null || value === '') continue;
          if (!targets.has(String(value))) orphans.push(`${c.table}.${fk.column}=${value} -> ${fk.table}.${fk.refColumn}`);
        }
      }
    }
    // The four links the sheet names, also when the schema doesn't declare them.
    const companies = new Set(tables.companies.map((c) => String(c.company_id)));
    for (const c of COLLECTIONS) {
      if (c.table === 'fx_rates' || c.table === 'companies') continue;
      for (const row of tables[c.table] ?? []) {
        if ('company_id' in row && row.company_id != null && !companies.has(String(row.company_id))) orphans.push(`${c.table}.company_id=${row.company_id}`);
      }
    }
    test.info().annotations.push({ type: 'data', description: `${orphans.length} orphan reference(s)` });
    expect(orphans.slice(0, 50), 'no orphan references').toEqual([]);
    observe('MongoDB checked through GET /api/data/snapshot; links taken from the snapshot schema.');
  });

  test('TC-ERP-109 - Total record count after restore', async ({ erpData }) => {
    if (SKIP_ERP_RESTORE) observe('SKIP_ERP_RESTORE=1: counting the current data without restoring first.');
    else await restoreSampleData();

    await erpData.open();
    const counts = await erpData.cardCounts();
    const total = Object.values(counts).reduce((s, n) => s + n, 0);

    test.info().annotations.push({ type: 'data', description: JSON.stringify(counts) });
    expect(Object.keys(counts), 'all 11 cards').toHaveLength(11);
    expect(total, 'total of the 11 card counts').toBe(BASELINE_TOTAL);
  });
});
