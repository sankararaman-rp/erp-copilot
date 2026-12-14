import { test, expect, observe } from '../../admin-common/support/fixtures';
import { exportFrom } from '../../admin-common/support/exports';
import {
  auditMark,
  findColumn,
  markOurs,
  maybeColumn,
  postRecord,
  recordsWithId,
  serverCounts,
  tableInfo,
  tableRows,
  validRecord,
  waitForAudit,
  type Row,
  type TableInfo,
} from '../../admin-common/support/panels-api';
import { COLLECTIONS, PANEL_PATHS, PANEL_TIMEOUTS, type TableName } from '../../admin-common/support/panels-config';
import {
  expectRejectedByApi,
  expectSavedByApi,
  expectSavedInForm,
  idOf,
  openForm,
  qaCompany,
} from '../support/erp-write-helpers';

/**
 * ERP Data > Add record in the other 10 collections.
 * Every collection has "+ Add record" with one field per column; foreign keys are dropdowns of existing
 * records, so a bad reference cannot be picked in the form. The rule checks therefore send the record
 * through the same API the form uses (POST /api/data/records) - the server is what must refuse it.
 * Column names are read from the snapshot schema (no names are guessed where the schema can say).
 * Every record created here is deleted after the test.
 */

/** A company id that does not exist (the sheet's C999 when free). */
async function unknownCompanyId(): Promise<string> {
  const ids = new Set((await tableRows('companies')).map((r) => String(r.company_id)));
  return ['C999', 'CX999', 'ZZ999'].find((id) => !ids.has(id))!;
}

/** Name of the column of `info` that is a foreign key to `table`. */
function fkTo(info: TableInfo, table: string): string {
  const fk = info.foreignKeys.find((f) => f.table === table);
  if (!fk) throw new Error(`${info.name} has no foreign key to ${table}`);
  return fk.column;
}

/** Existing value of `column` in `table` matching `pattern` (case-insensitive), e.g. the "Customer" spelling. */
async function valueLike(table: TableName, column: string, pattern: RegExp): Promise<string> {
  const value = (await tableRows(table)).map((r) => String(r[column])).find((v) => pattern.test(v));
  expect(value, `${table}.${column} has a value like ${pattern}`).toBeTruthy();
  return value!;
}

test.describe('Add record - other collections', () => {
  test('TC-ERP-088 - Add record available in every collection', async ({ erpData }) => {
    await erpData.open();
    for (const c of COLLECTIONS) {
      await erpData.openCollection(c.label);
      await expect(erpData.addRecord, `${c.label}: '+ Add record' shown`).toBeVisible();
      await erpData.openAddRecord();
      const info = await tableInfo(c.table);
      expect(await erpData.form.fieldNames(), `${c.label}: the collection's fields`).toEqual(info.columns.map((col) => col.name));
      await erpData.form.cancel.click();
      await expect(erpData.form.modal).toBeHidden();
      await erpData.goBack();
      await erpData.waitForCards();
    }
  });

  test('TC-ERP-089 - ERP Modules: company must exist', async ({ erpData, records }) => {
    const info = await tableInfo('erp_modules');
    await expectRejectedByApi(records, 'erp_modules', await validRecord('erp_modules', { company_id: await unknownCompanyId() }), 'module for C999');

    const valid = await validRecord('erp_modules', { company_id: 'C001' });
    await expectSavedByApi(records, 'erp_modules', valid, 'module for C001');

    await erpData.open();
    await erpData.openCompany('C001');
    await erpData.companyCard('ERP Modules').click();
    await erpData.waitForRecords('ERP Modules');
    await erpData.searchFor(String(valid[info.primaryKey]));
    await expect(erpData.row(String(valid[info.primaryKey])), 'visible in the C001 company view').toBeVisible();
  });

  test('TC-ERP-090 - Chart of Accounts: duplicate code and invalid type', async ({ records }) => {
    const info = await tableInfo('chart_of_accounts');
    const code = findColumn(info, /(^|_)(code|number|no)$/, /code|number/);
    const type = findColumn(info, /(^|_)type$/, /type/);
    const [existing] = await tableRows('chart_of_accounts');
    const other = (await tableRows('companies')).find((c) => c.company_id !== existing.company_id)!;

    // 1. Same code, same company
    await expectRejectedByApi(
      records,
      'chart_of_accounts',
      await validRecord('chart_of_accounts', { [code]: existing[code], company_id: existing.company_id }),
      'duplicate code in the same company',
    );
    // 2. Same code, another company (allowed - confirm)
    const otherCompany = await validRecord('chart_of_accounts', { [code]: existing[code], company_id: other.company_id });
    const clash = (await tableRows('chart_of_accounts')).some((r) => r.company_id === other.company_id && r[code] === existing[code]);
    if (clash) observe(`${other.company_id} already has code ${existing[code]}; step 2 skipped.`);
    else await expectSavedByApi(records, 'chart_of_accounts', otherCompany, 'same code in another company');
    // 3. Invalid type
    await expectRejectedByApi(records, 'chart_of_accounts', await validRecord('chart_of_accounts', { [type]: 'Assets123' }), "type 'Assets123'");
    const types = new Set((await tableRows('chart_of_accounts')).map((r) => String(r[type])));
    for (const t of types) expect(['Asset', 'Liability', 'Equity', 'Income', 'Expense', 'Revenue'], `sample account type ${t}`).toContain(t);
  });

  test('TC-ERP-091 - Business Partners: partner type and company', async ({ records }) => {
    const info = await tableInfo('partners');
    const type = findColumn(info, /(^|_)(partner_)?type$/, /type/);
    const customer = await valueLike('partners', type, /customer/i);
    const vendor = await valueLike('partners', type, /vendor/i);

    await expectSavedByApi(records, 'partners', await validRecord('partners', { [type]: customer }), 'Customer');
    await expectSavedByApi(records, 'partners', await validRecord('partners', { [type]: vendor }), 'Vendor');
    await expectRejectedByApi(records, 'partners', await validRecord('partners', { [type]: 'Supplier123' }), "type 'Supplier123'");
    await expectRejectedByApi(records, 'partners', await validRecord('partners', { [type]: '' }), 'blank type');
    await expectRejectedByApi(records, 'partners', await validRecord('partners', { company_id: await unknownCompanyId() }), 'company C999');
  });

  test('TC-ERP-092 - Items: numeric fields', async ({ records }) => {
    const info = await tableInfo('items');
    const numeric = info.columns.filter((c) => /price|cost/.test(c.name)).map((c) => c.name);
    expect(numeric.length, 'items have price / cost fields').toBeGreaterThan(0);

    for (const column of numeric) {
      for (const bad of [-100, 'abc']) {
        await expectRejectedByApi(records, 'items', await validRecord('items', { [column]: bad }), `${column} = ${bad}`);
      }
      const decimal = await validRecord('items', { [column]: 12.345 });
      await expectSavedByApi(records, 'items', decimal, `${column} = 12.345`);
      const [saved] = await recordsWithId('items', await idOf('items', decimal));
      expect(Number(saved[column]), `${column}: decimals kept with correct precision`).toBeCloseTo(12.345, 2);
      // 0 is listed in the sheet's data without an expected outcome: recorded only.
      const zero = await validRecord('items', { [column]: 0 });
      records.track('items', await idOf('items', zero));
      const res = await postRecord('items', zero);
      observe(`items.${column} = 0 -> ${res.status()}`);
    }
  });

  test('TC-ERP-093 - Invoices & Bills: partner link and AR/AP rule', async ({ records }) => {
    const info = await tableInfo('documents');
    const partnerCol = fkTo(info, 'partners');
    const docType = findColumn(info, /doc_type/, /type/);
    const pInfo = await tableInfo('partners');
    const pType = findColumn(pInfo, /(^|_)(partner_)?type$/, /type/);
    const partners = await tableRows('partners');
    const vendor = partners.find((p) => /vendor/i.test(String(p[pType])))!;
    const customer = partners.find((p) => /customer/i.test(String(p[pType])))!;
    const invoice = await valueLike('documents', docType, /invoice/i);
    const bill = await valueLike('documents', docType, /bill/i);
    const fromInvoice = (r: Row) => r[docType] === invoice;
    const before = (await serverCounts()).documents;

    await expectRejectedByApi(records, 'documents', await validRecord('documents', { [partnerCol]: 'NO-SUCH-PARTNER' }), 'unknown partner');
    await expectRejectedByApi(
      records,
      'documents',
      await validRecord('documents', { [docType]: invoice, [partnerCol]: vendor[pInfo.primaryKey], company_id: vendor.company_id }, fromInvoice),
      'Invoice (AR) for a Vendor',
    );
    await expectRejectedByApi(
      records,
      'documents',
      await validRecord('documents', { [docType]: bill, [partnerCol]: customer[pInfo.primaryKey], company_id: customer.company_id }),
      'Bill (AP) for a Customer',
    );
    await expectSavedByApi(
      records,
      'documents',
      await validRecord('documents', { [docType]: invoice, [partnerCol]: customer[pInfo.primaryKey], company_id: customer.company_id }, fromInvoice),
      'valid Invoice for a Customer',
    );
    expect((await serverCounts()).documents, 'count goes to +1 (1051 after a restore)').toBe(before + 1);
  });

  test('TC-ERP-094 - Invoices & Bills: amounts and dates', async ({ records }) => {
    const info = await tableInfo('documents');
    const amount = findColumn(info, /^total$/, /total|amount/);
    const issue = findColumn(info, /issue_date|invoice_date|doc_date|^date$/, /date/);
    const due = findColumn(info, /due_date/, /due/);

    for (const bad of [0, -100, 'abc', 1e12]) {
      await expectRejectedByApi(records, 'documents', await validRecord('documents', { [amount]: bad }), `${amount} = ${bad}`);
    }
    await expectRejectedByApi(records, 'documents', await validRecord('documents', { [issue]: '2026-03-10', [due]: '2026-03-01' }), 'due date before invoice date');
    await expectRejectedByApi(records, 'documents', await validRecord('documents', { [issue]: '2026-02-31' }), 'date 31-02');
    await expectSavedByApi(records, 'documents', await validRecord('documents', { [issue]: '2026-03-01', [due]: '2026-03-01' }), 'due date on the invoice date');
  });

  test('TC-ERP-095 - Invoices & Bills: currency without a rate', async ({ records }) => {
    const info = await tableInfo('documents');
    const currency = maybeColumn(info, /currency/);
    if (!currency) {
      observe('Invoices & Bills have no currency column; the currency comes from the company.');
      return;
    }
    const rates = new Set((await tableRows('fx_rates')).map((r) => Object.values(r).map(String)).flat());
    const missing = ['JPY', 'CHF', 'CAD', 'AUD', 'CNY', 'ZAR'].find((c) => !rates.has(c))!;
    await expectRejectedByApi(records, 'documents', await validRecord('documents', { [currency]: missing }), `currency ${missing}`);
  });

  test('TC-ERP-096 - Payments: invoice link', async ({ erpData, records }) => {
    const info = await tableInfo('payments');
    const docCol = fkTo(info, 'documents');
    await expectRejectedByApi(records, 'payments', await validRecord('payments', { [docCol]: 'NO-SUCH-DOC' }), 'unknown invoice / bill');

    // A valid payment must stay within the invoice's open balance (the server checks it), so copy a
    // payment whose invoice still has at least 1.00 open and pay 1.00.
    const amountCol = findColumn(info, /^amount$/, /amount/);
    const docInfo = await tableInfo('documents');
    const docTotal = findColumn(docInfo, /^total$/, /total|amount/);
    const allDocs = await tableRows('documents');
    const allPayments = await tableRows('payments');
    const openOf = (docId: unknown): number => {
      const d = allDocs.find((x) => x[docInfo.primaryKey] === docId);
      const paid = allPayments.filter((p) => p[docCol] === docId).reduce((sum, p) => sum + Number(p[amountCol]), 0);
      return d ? Number(d[docTotal]) - paid : 0;
    };
    const valid = await validRecord('payments', { [amountCol]: 1 }, (p) => openOf(p[docCol]) >= 1);
    expect(openOf(valid[docCol]), 'an invoice with an open balance was found').toBeGreaterThanOrEqual(1);
    await expectSavedByApi(records, 'payments', valid, 'valid payment');
    const docs = await tableRows('documents');
    const dInfo = await tableInfo('documents');
    const doc = docs.find((d) => d[dInfo.primaryKey] === valid[docCol])!;
    const companyId = String(valid.company_id ?? doc.company_id);

    await erpData.open();
    await erpData.openCompany(companyId);
    await erpData.companyCard('Payments').click();
    await erpData.waitForRecords('Payments');
    await erpData.searchFor(String(valid[info.primaryKey]));
    await expect(erpData.row(String(valid[info.primaryKey])), "shown under the invoice's company").toBeVisible();
  });

  test('TC-ERP-097 - Payments: overpayment and negative amount', async ({ records }) => {
    const info = await tableInfo('payments');
    const docCol = fkTo(info, 'documents');
    const amount = findColumn(info, /^amount$/, /amount/);
    const dInfo = await tableInfo('documents');
    const total = findColumn(dInfo, /^total$/, /total|amount/);
    const payments = await tableRows('payments');
    const docs = await tableRows('documents');
    const doc = docs.find((d) => payments.some((p) => p[docCol] === d[dInfo.primaryKey]))!;
    const paid = payments.filter((p) => p[docCol] === doc[dInfo.primaryKey]).reduce((s, p) => s + Number(p[amount]), 0);
    const open = Number(doc[total]) - paid;

    await expectRejectedByApi(
      records,
      'payments',
      await validRecord('payments', { [docCol]: doc[dInfo.primaryKey], [amount]: Math.max(open, 0) + 1000 }),
      'payment above the open balance',
    );
    await expectRejectedByApi(records, 'payments', await validRecord('payments', { [amount]: -50 }), 'negative amount');

    const status = maybeColumn(dInfo, /status/);
    const balance = maybeColumn(dInfo, /balance|amount_due|open/);
    if (!status && !balance) observe('Invoices & Bills have no balance / status field to update after a payment.');
  });

  test('TC-ERP-098 - Journal Entries: account link', async ({ records }) => {
    const info = await tableInfo('journal_entries');
    const accountCol = fkTo(info, 'chart_of_accounts');
    const aInfo = await tableInfo('chart_of_accounts');
    const accounts = await tableRows('chart_of_accounts');

    await expectRejectedByApi(records, 'journal_entries', await validRecord('journal_entries', { [accountCol]: 'NO-SUCH-ACCOUNT' }), 'account not in Chart of Accounts');

    const entry = await validRecord('journal_entries');
    const ownCompany = String(entry.company_id ?? accounts.find((a) => a[aInfo.primaryKey] === entry[accountCol])?.company_id);
    const foreign = accounts.find((a) => String(a.company_id) !== ownCompany)!;
    await expectRejectedByApi(records, 'journal_entries', { ...entry, [accountCol]: foreign[aInfo.primaryKey] }, 'account of another company');
  });

  test('TC-ERP-099 - Journal Entries: balance rules', async ({ records }) => {
    const info = await tableInfo('journal_entries');
    const debit = findColumn(info, /debit/);
    const credit = findColumn(info, /credit/);

    await expectRejectedByApi(records, 'journal_entries', await validRecord('journal_entries', { [debit]: 100, [credit]: 50 }), 'debit not equal to credit');
    await expectRejectedByApi(records, 'journal_entries', await validRecord('journal_entries', { [debit]: 100, [credit]: 100 }), 'debit and credit both on one line');
    await expectRejectedByApi(records, 'journal_entries', await validRecord('journal_entries', { [debit]: 0, [credit]: 0 }), 'both zero');
  });

  test('TC-ERP-100 - Financial Statements: links', async ({ records }) => {
    const info = await tableInfo('financial_statements');
    const period = findColumn(info, /fiscal_year|year|period/);
    const currency = maybeColumn(info, /currency/);

    await expectRejectedByApi(records, 'financial_statements', await validRecord('financial_statements', { company_id: await unknownCompanyId() }), 'unknown company');
    await expectRejectedByApi(records, 'financial_statements', await validRecord('financial_statements', { [period]: 'abcd' }), 'invalid period');
    if (currency) {
      const rates = new Set((await tableRows('fx_rates')).map((r) => Object.values(r).map(String)).flat());
      const missing = ['JPY', 'CHF', 'CAD', 'AUD', 'CNY'].find((c) => !rates.has(c))!;
      await expectRejectedByApi(records, 'financial_statements', await validRecord('financial_statements', { [currency]: missing }), `currency ${missing}`);
    } else observe('Financial Statements have no currency column.');
    // Valid: a year no statement of that company uses yet.
    const base = await validRecord('financial_statements');
    const used = (await tableRows('financial_statements')).filter((r) => r.company_id === base.company_id).map((r) => Number(r[period]));
    const freeYear = typeof base[period] === 'number' || /^\d{4}$/.test(String(base[period])) ? Math.max(...used, 2000) + 1 : base[period];
    await expectSavedByApi(records, 'financial_statements', { ...base, [period]: freeYear }, 'valid statement');
  });

  test('TC-ERP-101 - Budgets: amount, period, company', async ({ erpData, records }) => {
    const info = await tableInfo('budgets');
    const amount = findColumn(info, /budget_amount|^amount$/, /amount|budget/);
    const period = findColumn(info, /fiscal_year|year|period/);

    await expectRejectedByApi(records, 'budgets', await validRecord('budgets', { [amount]: -500 }), 'negative amount');
    await expectRejectedByApi(records, 'budgets', await validRecord('budgets', { [period]: 'abcd' }), 'invalid year / period');
    await expectRejectedByApi(records, 'budgets', await validRecord('budgets', { company_id: await unknownCompanyId() }), 'unknown company');
    const valid = await validRecord('budgets');
    await expectSavedByApi(records, 'budgets', valid, 'valid budget');

    await erpData.open();
    await erpData.openCompany(String(valid.company_id));
    await erpData.companyCard('Budgets').click();
    await erpData.waitForRecords('Budgets');
    await erpData.searchFor(String(valid[info.primaryKey]));
    await expect(erpData.row(String(valid[info.primaryKey])), 'shown in the company view').toBeVisible();
  });

  test('TC-ERP-102 - Exchange Rates: add a currency', async ({ erpData, records }) => {
    const info = await tableInfo('fx_rates');
    const currency = findColumn(info, /currency|code/);
    const rate = findColumn(info, /rate/);
    const existing = (await tableRows('fx_rates')).map((r) => String(r[currency]));
    const code = ['JPY', 'CHF', 'CAD', 'AUD', 'CNY', 'NZD', 'SEK', 'NOK'].find((c) => !existing.includes(c))!;
    expect(code, 'a currency not in the list yet').toBeTruthy();
    markOurs('fx_rates', code); // checked unused above, so cleanup may delete it
    // The server refuses a rate identical to an existing one, so use a rate no currency has.
    const rates = new Set((await tableRows('fx_rates')).map((r) => Number(r[rate]).toFixed(4)));
    let value = 0.0123;
    while (rates.has(value.toFixed(4))) value = Number((value + 0.0001).toFixed(4));
    const before = (await serverCounts()).fx_rates;

    // 1. Add the currency through the form
    await openForm(erpData, 'fx_rates');
    const fx = await validRecord('fx_rates', { [currency]: code, [rate]: value });
    await expectSavedInForm(erpData, records, 'fx_rates', fx);
    expect((await serverCounts()).fx_rates, `count ${before} > ${before + 1}`).toBe(before + 1);

    // 2. Companies > Add record now accepts it
    await expectSavedByApi(records, 'companies', await qaCompany({ currency: code }), `company in ${code}`);
  });

  test('TC-ERP-103 - Exchange Rates: invalid and duplicate', async ({ records }) => {
    const info = await tableInfo('fx_rates');
    const currency = findColumn(info, /currency|code/);
    const rate = findColumn(info, /rate/);
    const existing = (await tableRows('fx_rates')).map((r) => String(r[currency]));
    const code = ['CHF', 'CAD', 'AUD', 'CNY', 'NZD'].find((c) => !existing.includes(c))!;

    for (const bad of [0, -1, 'abc']) {
      await expectRejectedByApi(records, 'fx_rates', await validRecord('fx_rates', { [currency]: code, [rate]: bad }), `rate ${bad}`);
    }
    const before = (await tableRows('fx_rates')).filter((r) => r[currency] === 'USD').length;
    const dup = await validRecord('fx_rates', { [currency]: 'USD' });
    records.track('fx_rates', await idOf('fx_rates', dup));
    const res = await postRecord('fx_rates', dup);
    expect(res.status(), 'duplicate USD refused').toBeGreaterThanOrEqual(400);
    expect(await res.text(), 'clear message').toMatch(/already exists|duplicate|exists/i);
    expect((await tableRows('fx_rates')).filter((r) => r[currency] === 'USD'), 'still one USD rate').toHaveLength(before);
  });

  test('TC-ERP-104 - Add record creates an Audit log event', async ({ erpData, records }) => {
    const mark = await auditMark();
    const startedAt = Date.now();
    await openForm(erpData, 'companies');
    const company = await qaCompany();
    await expectSavedInForm(erpData, records, 'companies', company);

    const entry = await waitForAudit(
      mark,
      (a) => /add|creat|insert|record/i.test(a.action) && a.detail.includes(String(company.company_id)),
      'record added',
    );
    expect(entry.actor.toLowerCase(), 'actor').toBe(erpData.adminEmail.toLowerCase());
    expect(entry.detail, 'detail names the collection').toMatch(/compan/i);
    expect(entry.ts, 'time').toBeGreaterThanOrEqual(startedAt - 60_000);

    await erpData.goto(PANEL_PATHS.audit);
    const top = erpData.page.getByTestId('adm-audit-row').first();
    await expect(top, 'top event in the Audit log').toContainText(String(company.company_id), { timeout: PANEL_TIMEOUTS.ready });
  });

  test('TC-ERP-105 - Chat uses the new record', async ({ erpData, chat, records }) => {
    const company = await qaCompany();
    await expectSavedByApi(records, 'companies', company, 'QA Test Industries');

    await erpData.openAsAdmin(PANEL_PATHS.chat);
    await expect(chat.composer).toBeVisible({ timeout: PANEL_TIMEOUTS.ready });
    await chat.composer.fill(`What is the currency of ${company.name}?`);
    await chat.sendAndWait(PANEL_TIMEOUTS.reply);

    expect(await chat.replyText(), 'answers INR').toMatch(/\bINR\b/);
  });

  test('TC-ERP-106 - SQL export includes the new record', async ({ page, settings, records }) => {
    const company = await qaCompany();
    await expectSavedByApi(records, 'companies', company, 'QA Test Industries');

    await settings.open();
    const file = await exportFrom(page, () => settings.exportSql.click());

    const inserts = file.text.split('\n').filter((line) => line.includes(String(company.company_id)));
    expect(inserts.join('\n'), 'INSERT for the new record').toContain(String(company.name).replace(/'/g, "''"));
    expect(file.text, 'inside an INSERT INTO companies').toMatch(/INSERT INTO companies/i);
    observe(`SQL export came ${file.via === 'download' ? 'as a download' : 'through the clipboard (no download capability outside claude.ai)'}.`);
  });
});

