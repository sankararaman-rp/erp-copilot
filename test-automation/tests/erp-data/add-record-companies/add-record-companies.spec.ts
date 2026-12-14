import { test, expect, observe } from '../../admin-common/support/fixtures';
import { adminSession } from '../../dashboard/support/admin-api';
import {
  postRecord,
  recordsWithId,
  serverCounts,
  tableInfo,
  tableRows,
  type Row,
} from '../../admin-common/support/panels-api';
import { PANEL_PATHS, PANEL_TIMEOUTS, PAYLOADS, recordsLabel, SAMPLE_COMPANIES } from '../../admin-common/support/panels-config';
import {
  countRecordPosts,
  expectRejectedByApi,
  expectRejectedInForm,
  expectSavedByApi,
  expectSavedInForm,
  openForm,
  qaCompany,
  saveInForm,
} from '../support/erp-write-helpers';

/**
 * ERP Data > Companies > Add record.
 * The form has one field per column of the companies table (erp-record-field-<column>); foreign keys
 * (e.g. currency -> Exchange Rates, if the schema links it) are dropdowns of existing values, the rest
 * are inputs. Nothing is checked in the browser: Save always sends POST /api/data/records and the
 * SERVER validates (field errors come back in body.fields, a general one in a banner).
 * Where a dropdown makes a bad value impossible to type, the same value is sent through the API so the
 * server's validation is still tested. Every record saved here is deleted after the test.
 */

test.describe('Add record - Companies', () => {
  test('TC-ERP-069 - Open the Add record form', async ({ erpData }) => {
    await openForm(erpData, 'companies');
    const info = await tableInfo('companies');

    await expect(erpData.form.title, 'form is for Companies').toHaveText(/add company/i);
    expect(await erpData.form.fieldNames(), 'one field per column').toEqual(info.columns.map((c) => c.name));
    expect((await erpData.form.requiredFields()).length, 'required fields are marked').toBeGreaterThan(0);
    await expect(erpData.form.save, 'Save button').toBeVisible();
    await expect(erpData.form.cancel, 'Cancel button').toBeVisible();
    await expect(erpData.form.fields.first(), 'focus in the first field').toBeFocused({ timeout: PANEL_TIMEOUTS.ui });
  });

  test('TC-ERP-070 - Add a valid company', async ({ erpData, records }) => {
    const before = await serverCounts();
    await openForm(erpData, 'companies');
    const company = await qaCompany();

    await expectSavedInForm(erpData, records, 'companies', company);

    await erpData.searchFor('QA Test');
    await expect(erpData.row(String(company.company_id)), 'record appears when searching "QA Test"').toBeVisible();
    await erpData.searchFor('');
    await expect(erpData.rowCount, 'count goes up by one').toHaveText(recordsLabel(before.companies + 1));
    await erpData.goBack();
    await erpData.waitForCards();
    expect(await erpData.cardCount('Companies'), 'Companies card').toBe(before.companies + 1);
    expect(await recordsWithId('companies', String(company.company_id)), 'document present on the server').toHaveLength(1);
    observe('MongoDB checked through GET /api/data/snapshot (the documents the app serves).');
  });

  test('TC-ERP-071 - New company persists', async ({ erpData, records }) => {
    const company = await qaCompany();
    await openForm(erpData, 'companies');
    await expectSavedInForm(erpData, records, 'companies', company);
    const id = String(company.company_id);

    const expectStillThere = async (when: string) => {
      await erpData.open();
      await erpData.openCollection('Companies');
      await erpData.searchFor(id);
      const [row] = await erpData.readRows();
      expect(row, `${when}: record still present`).toBeTruthy();
      expect(row['name'], `${when}: same name`).toBe(String(company.name));
      for (const field of ['industry', 'country', 'city', 'currency', 'fiscal year start', 'erp system', 'legacy system']) {
        const column = field.replace(/ /g, '_');
        if (field in row) expect(row[field], `${when}: ${field}`).toBe(String(company[column]));
      }
    };

    // 1. Refresh
    await erpData.reload();
    await expectStillThere('after refresh');

    // 2. Log out and log in
    await erpData.logout();
    await erpData.signInAgain(await adminSession(), PANEL_PATHS.erpData);
    await expectStillThere('after log out / log in');
  });

  test('TC-ERP-072 - Company ID generation', async ({ erpData, records }) => {
    await openForm(erpData, 'companies');
    const idField = erpData.form.field('company_id');
    const prefilled = (await idField.inputValue()).trim();
    const existing = (await tableRows('companies')).map((r) => String(r.company_id));

    if (prefilled) {
      // Auto-generated: the next unique id, no gaps or duplicates.
      const highest = Math.max(...existing.map((id) => Number(id.replace(/\D/g, ''))));
      expect(prefilled, 'next id').toBe(`C${String(highest + 1).padStart(3, '0')}`);
      const company = await qaCompany({ company_id: prefilled });
      await expectSavedInForm(erpData, records, 'companies', company);
    } else {
      // Manual: the field is required and validated.
      observe('Company id is typed by the admin (not generated); checking it is required and validated.');
      expect(await erpData.form.requiredFields(), 'company id marked required').toContain('company_id');
      const blank = await qaCompany();
      records.track('companies', String(blank.company_id));
      await erpData.form.fill({ ...blank, company_id: '' });
      const res = await erpData.form.submit();
      expect(res.status(), 'blank id refused').toBeGreaterThanOrEqual(400);
      await expect(erpData.form.error('company_id').or(erpData.form.banner).first(), 'error for the missing id').not.toBeEmpty();
      const company = await qaCompany();
      await expectSavedInForm(erpData, records, 'companies', company);
    }
  });

  test('TC-ERP-073 - Duplicate company ID', async ({ erpData, records }) => {
    const before = (await serverCounts()).companies;
    await openForm(erpData, 'companies');
    const company = await qaCompany({ company_id: SAMPLE_COMPANIES.acme.company_id });

    const res = await saveInForm(erpData, records, 'companies', company);
    expect(res, 'request sent').not.toBeNull();
    expect(res!.status(), 'duplicate refused').toBeGreaterThanOrEqual(400);
    await expect(erpData.form.error('company_id').or(erpData.form.banner).first(), "clear message (e.g. 'ID already exists')").toHaveText(
      /already exists|duplicate|in use|taken/i,
    );
    expect(await recordsWithId('companies', 'C001'), 'no duplicate in the DB').toHaveLength(1);
    expect((await serverCounts()).companies, 'count unchanged').toBe(before);
    expect((await recordsWithId('companies', 'C001'))[0].name, 'sample C001 untouched').toBe(SAMPLE_COMPANIES.acme.name);
  });

  test('TC-ERP-074 - Duplicate ID with different case or spaces', async ({ records }) => {
    const before = (await serverCounts()).companies;
    for (const variant of ['c001', ' C001 ']) {
      const company = await qaCompany({ company_id: variant });
      records.track('companies', variant);
      const res = await postRecord('companies', company);
      const body = await res.text();
      test.info().annotations.push({ type: 'response', description: `id "${variant}": ${res.status()} ${body.slice(0, 120)}` });
      expect(await recordsWithId('companies', 'C001', true), `"${variant}": no near-duplicate of C001`).toHaveLength(1);
    }
    expect((await serverCounts()).companies, 'count unchanged').toBe(before);
    expect((await recordsWithId('companies', 'C001'))[0].name, 'C001 untouched').toBe(SAMPLE_COMPANIES.acme.name);
  });

  test('TC-ERP-075 - Required field left blank', async ({ erpData, records }) => {
    await openForm(erpData, 'companies');
    await expectRejectedInForm(erpData, records, 'companies', await qaCompany({ name: '' }), 'name blank', 'name');
  });

  test('TC-ERP-076 - Save an empty form', async ({ page, erpData }) => {
    const before = (await serverCounts()).companies;
    await openForm(erpData, 'companies');
    const posts = countRecordPosts(page);
    const answer = page.waitForResponse((r) => r.url().includes('/api/data/records') && r.request().method() === 'POST', { timeout: PANEL_TIMEOUTS.server }).catch(() => null);

    await erpData.form.save.click();
    const res = await answer;

    if (res) expect(res.status(), 'empty record refused (400)').toBe(400);
    else expect(posts.count, 'no request sent').toBe(0);
    await expect(erpData.form.modal, 'form stays open').toBeVisible();
    const required = await erpData.form.requiredFields();
    const errors = await erpData.form.errors();
    expect(Object.keys(errors).sort(), 'an error on every required field').toEqual(expect.arrayContaining(required));
    expect((await serverCounts()).companies, 'no record created').toBe(before);
  });

  test('TC-ERP-077 - Spaces-only values', async ({ erpData, records }) => {
    await openForm(erpData, 'companies');
    await expectRejectedInForm(erpData, records, 'companies', await qaCompany({ name: '   ' }), 'name of spaces only', 'name');
  });

  test('TC-ERP-078 - Invalid currency code', async ({ erpData, records }) => {
    const rates = (await tableRows('fx_rates')).map((r) => Object.values(r).map(String)).flat();
    await openForm(erpData, 'companies');
    const isDropdown = (await erpData.form.field('currency').evaluate((el) => el.tagName)) === 'SELECT';
    if (isDropdown) observe('Currency is a dropdown of Exchange Rates in the form; invalid codes were sent through the API.');

    for (const bad of ['XYZ', '123']) {
      await expectRejectedByApi(records, 'companies', await qaCompany({ currency: bad }), `currency ${bad}`);
    }
    // Lowercase: normalised to USD, or rejected.
    const lower = await qaCompany({ currency: 'usd' });
    records.track('companies', String(lower.company_id));
    const res = await postRecord('companies', lower);
    const [saved] = await recordsWithId('companies', String(lower.company_id));
    if (res.status() < 300) expect(saved?.currency, "'usd' is stored as USD").toBe('USD');
    else expect(saved, "'usd' rejected: nothing stored").toBeUndefined();
    expect(rates, 'USD exists in Exchange Rates').toContain('USD');
  });

  test('TC-ERP-079 - Currency without an exchange rate', async ({ records }) => {
    const rates = new Set((await tableRows('fx_rates')).map((r) => Object.values(r).map(String)).flat());
    const missing = ['JPY', 'CHF', 'CAD', 'AUD', 'CNY', 'ZAR', 'NZD'].find((c) => !rates.has(c));
    expect(missing, 'an ISO code with no exchange rate').toBeTruthy();
    await expectRejectedByApi(records, 'companies', await qaCompany({ currency: missing }), `currency ${missing} without a rate`);
  });

  test('TC-ERP-080 - Fiscal year start format', async ({ erpData, records }) => {
    for (const bad of ['13-01', '02-30', '2026-04-01', 'April', '4-1']) {
      await expectRejectedByApi(records, 'companies', await qaCompany({ fiscal_year_start: bad }), `fiscal year start ${bad}`);
    }
    for (const good of ['01-01', '04-01', '07-01', '10-01']) {
      await expectSavedByApi(records, 'companies', await qaCompany({ fiscal_year_start: good }), `fiscal year start ${good}`);
    }
    // One invalid value through the form, to see the format message.
    await openForm(erpData, 'companies');
    await expectRejectedInForm(erpData, records, 'companies', await qaCompany({ fiscal_year_start: '13-01' }), 'fiscal year start 13-01', 'fiscal_year_start');
    await expect(erpData.form.error('fiscal_year_start'), 'format message (MM-DD)').toHaveText(/MM-DD|format|month/i);
  });

  test('TC-ERP-081 - Maximum field length', async ({ page, erpData, records }) => {
    await openForm(erpData, 'companies');
    const company = await qaCompany({ name: `PW long ${'N'.repeat(260)}`, city: 'C'.repeat(200) });
    const res = await saveInForm(erpData, records, 'companies', company);
    expect(res, 'request sent').not.toBeNull();

    if (res!.status() >= 400) {
      await expect(erpData.form.modal).toBeVisible();
      await expect(erpData.form.error('name').or(erpData.form.error('city')).or(erpData.form.banner).first(), 'length message').toHaveText(
        /long|characters|at most|max/i,
      );
    } else {
      observe('Long values were accepted; checking the table still lays out.');
      await expect(erpData.form.modal).toBeHidden({ timeout: PANEL_TIMEOUTS.ui });
      await erpData.searchFor(String(company.company_id));
      const row = erpData.row(String(company.company_id));
      await expect(row).toBeVisible();
      const box = await row.boundingBox();
      expect(box!.height, 'row does not explode in height').toBeLessThan(400);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow, 'page does not scroll sideways (table scrolls inside its card)').toBeLessThanOrEqual(1);
    }
  });

  test('TC-ERP-082 - Special characters and Unicode', async ({ erpData, records, dialogs }) => {
    for (const name of ["O'Brien & Sons (Pvt) Ltd", ...PAYLOADS.unicode]) {
      await openForm(erpData, 'companies');
      const company = await qaCompany();
      const stored = `PW ${company.company_id} ${name}`;
      await expectSavedInForm(erpData, records, 'companies', { ...company, name: stored });

      await erpData.searchFor(name);
      const row = erpData.row(String(company.company_id));
      await expect(row, `"${name}" searchable`).toBeVisible();
      await expect(row, `"${name}" shown exactly as typed`).toContainText(stored);
      expect((await recordsWithId('companies', String(company.company_id)))[0].name, 'stored exactly').toBe(stored);
    }
    expect(dialogs).toEqual([]);
  });

  test('TC-ERP-083 - Cancel the form', async ({ page, erpData }) => {
    const before = (await serverCounts()).companies;
    await openForm(erpData, 'companies');
    const posts = countRecordPosts(page);

    for (const how of ['Cancel', 'X', 'Esc'] as const) {
      if (!(await erpData.form.modal.isVisible())) await erpData.openAddRecord();
      await erpData.form.fill({ name: 'PW cancelled company', city: 'Hyderabad' });
      if (how === 'Cancel') await erpData.form.cancel.click();
      else if (how === 'X') await erpData.form.close.click();
      else await page.keyboard.press('Escape');
      await expect(erpData.form.modal, `${how} closes the form`).toBeHidden({ timeout: PANEL_TIMEOUTS.ui });

      await erpData.openAddRecord();
      await expect(erpData.form.field('name'), `${how}: reopened form is empty`).toHaveValue('');
      await expect(erpData.form.field('city'), `${how}: reopened form is empty`).toHaveValue('');
    }
    expect(posts.count, 'nothing sent').toBe(0);
    expect((await serverCounts()).companies, 'count unchanged').toBe(before);
  });

  test('TC-ERP-084 - Double-click Save', async ({ page, erpData, records }) => {
    await openForm(erpData, 'companies');
    const company = await qaCompany();
    records.track('companies', String(company.company_id));
    await erpData.form.fill(company);
    const posts = countRecordPosts(page);

    await erpData.form.save.dblclick();
    await expect(erpData.form.modal).toBeHidden({ timeout: PANEL_TIMEOUTS.server });
    await page.waitForTimeout(2_000); // let a second request arrive, if any

    expect(await recordsWithId('companies', String(company.company_id)), 'exactly one record').toHaveLength(1);
    expect(posts.count, 'Save sent once (disabled while saving)').toBe(1);
  });

  test('TC-ERP-085 - Form is cleared after a successful save', async ({ erpData, records }) => {
    await openForm(erpData, 'companies');
    await expectSavedInForm(erpData, records, 'companies', await qaCompany());

    await erpData.openAddRecord();
    for (const column of ['company_id', 'name', 'industry', 'city']) {
      const field = erpData.form.field(column);
      if (await field.count()) await expect(field, `${column} is empty`).toHaveValue('');
    }
  });

  test('TC-ERP-086 - Save fails on the server', async ({ page, erpData, records }) => {
    await openForm(erpData, 'companies');
    const company = await qaCompany();
    records.track('companies', String(company.company_id));
    await erpData.form.fill(company);
    await page.route('**/api/data/records', (route) => route.abort());

    await erpData.form.save.click();

    await expect(erpData.form.banner.or(erpData.errorToasts).first(), 'error message').toBeVisible({ timeout: PANEL_TIMEOUTS.ui });
    await expect(erpData.form.modal, 'form stays open').toBeVisible();
    await expect(erpData.form.field('name'), 'values kept').toHaveValue(String(company.name));
    await page.unroute('**/api/data/records');
    expect(await recordsWithId('companies', String(company.company_id)), 'no partial record').toHaveLength(0);
  });

  test('TC-ERP-087 - Consistent values in fixed-list fields', async ({ erpData, records }) => {
    await openForm(erpData, 'companies');
    const variants: Record<string, string> = { country: 'india', currency: 'inr', erp_system: 'Netsuite', legacy_system: 'zoho books' };
    for (const [column, variant] of Object.entries(variants)) {
      const field = erpData.form.field(column);
      if (!(await field.count())) continue;
      if ((await field.evaluate((el) => el.tagName)) === 'SELECT') continue; // a dropdown cannot create variants
      const sample = (await tableRows('companies')).map((r) => String(r[column]));
      const canonical = sample.find((v) => v.toLowerCase() === variant.toLowerCase());
      const company: Row = await qaCompany({ [column]: variant });
      records.track('companies', String(company.company_id));
      await postRecord('companies', company);
      const [saved] = await recordsWithId('companies', String(company.company_id));
      if (saved) {
        expect(String(saved[column]), `${column}: '${variant}' stored as the list value '${canonical}', not a variant`).toBe(canonical ?? variant);
      }
    }
  });
});
