import { test, expect, observe, openSecondAdmin } from '../../admin-common/support/fixtures';
import { USER } from '../../login/support/test-data';
import { adminSession, rawRequest, updateUser } from '../../dashboard/support/admin-api';
import {
  adminRequest,
  expectRefused,
  noteResponse,
  postRecord,
  recordsWithId,
  serverCounts,
  snapshot,
  tableInfo,
  tokenOf,
} from '../../admin-common/support/panels-api';
import { PANEL_IDS, PANEL_PATHS, PANEL_TEXT, PANEL_TIMEOUTS, PAYLOADS, SECOND_ADMIN, SAMPLE_COMPANIES } from '../../admin-common/support/panels-config';
import { ErpDataPage } from '../../admin-common/support/panels.page';
import { expectSavedByApi, expiredToken, qaCompany, tamperToken } from '../support/erp-write-helpers';

/**
 * ERP Data > security.
 * The ERP data the panel lists comes from ONE endpoint, GET /api/data/snapshot (the whole database);
 * listing, searching and paging then happen in the browser, so there is no list / search API that
 * takes paging or search parameters. Writes go to POST /api/data/records.
 * Note: normal users also chat over ERP data (read only), so the snapshot may be open to them by
 * design; the admin-only ERP routes are checked for refusal and the snapshot answer is recorded.
 */

/** Data that must not come back from a refused request. */
const ERP_DATA = /Acme Manufacturing|"company_id"|"tables"/;

test.describe('Security', () => {
  test('TC-ERP-110 - User role cannot call the ERP list API', async () => {
    const token = await tokenOf(USER);

    await expectRefused(await rawRequest('GET', '/api/data/records', token), [403, 404], 'GET /api/data/records (user token)', ERP_DATA);
    await expectRefused(await rawRequest('GET', '/api/data/records/companies', token), [403, 404], 'GET /api/data/records/companies (user token)', ERP_DATA);

    const snap = await rawRequest('GET', '/api/data/snapshot', token);
    await noteResponse('GET /api/data/snapshot (user token)', snap);
    observe(`Users chat over ERP data read-only; GET /api/data/snapshot with a user token answered ${snap.status()}.`);
    expect(snap.status(), 'the ERP list (snapshot) is refused to the User role, as the sheet expects').toBe(403);
  });

  test('TC-ERP-111 - User role cannot add records via API', async ({ records }) => {
    const token = await tokenOf(USER);
    const before = await serverCounts();
    const company = await qaCompany();
    records.track('companies', String(company.company_id));

    await expectRefused(await postRecord('companies', company, token), [403], 'POST /api/data/records (user token)');
    expect(await recordsWithId('companies', String(company.company_id)), 'no record created').toHaveLength(0);
    expect((await serverCounts()).companies, 'count unchanged').toBe(before.companies);
  });

  test('TC-ERP-112 - No token on ERP APIs', async ({ records }) => {
    const company = await qaCompany();
    records.track('companies', String(company.company_id));

    await expectRefused(await rawRequest('GET', '/api/data/snapshot'), [401], 'GET /api/data/snapshot without Authorization', ERP_DATA);
    await expectRefused(await postRecord('companies', company, null), [401], 'POST /api/data/records without Authorization', ERP_DATA);
    await expectRefused(await rawRequest('DELETE', '/api/data/records/companies/C001'), [401], 'DELETE /api/data/records without Authorization');
    expect(await recordsWithId('companies', String(company.company_id)), 'no data written').toHaveLength(0);
  });

  test('TC-ERP-113 - Tampered or expired token', async ({ records }) => {
    const userToken = await tokenOf(USER);
    const { token: adminToken } = await adminSession();
    const company = await qaCompany();
    records.track('companies', String(company.company_id));

    // 1. Payload edited (role -> admin) without re-signing
    const tampered = tamperToken(userToken, { role: 'admin' });
    await expectRefused(await postRecord('companies', company, tampered), [401, 403], 'POST with a tampered user token (role: admin)', ERP_DATA);
    await expectRefused(await rawRequest('GET', '/api/data/snapshot', tamperToken(adminToken, { sub: 'someone-else' })), [401, 403], 'GET snapshot with a tampered admin token', ERP_DATA);
    // 2. Expired token
    await expectRefused(await rawRequest('GET', '/api/data/snapshot', expiredToken(adminToken)), [401, 403], 'GET snapshot with an expired token', ERP_DATA);
    expect(await recordsWithId('companies', String(company.company_id)), 'nothing written').toHaveLength(0);
  });

  test('TC-ERP-114 - Suspended admin loses access', async ({ browser, temp, records }) => {
    const creds = SECOND_ADMIN ?? (await temp.create({ tag: 'erp-admin2', role: 'admin' }));
    const second = await openSecondAdmin(browser, creds, PANEL_PATHS.erpData);
    const secondId = second.session!.user.id;
    try {
      const erp = new ErpDataPage(second.page);
      erp.session = second.session;
      await erp.waitForCards();
      await erp.openCollection('Companies');

      // 1. Suspend the second admin
      await updateUser(secondId, { status: 'suspended' });

      // 2. Second admin clicks Next (no request: paging is in the browser), then Add record
      await erp.next.click();
      await erp.openAddRecord();
      const company = await qaCompany();
      records.track('companies', String(company.company_id));
      await erp.form.fill(company);
      const res = await erp.form.submit();

      expect(res.status(), 'request rejected').toBeGreaterThanOrEqual(401);
      expect(res.status()).toBeLessThan(500);
      await expect(erp.loginEmail, 'second admin is logged out').toBeVisible({ timeout: PANEL_TIMEOUTS.ui });
      expect(await recordsWithId('companies', String(company.company_id)), 'nothing saved').toHaveLength(0);
      await expectRefused(await rawRequest('GET', '/api/data/snapshot', second.session!.token), [401, 403], 'snapshot with the suspended admin token', ERP_DATA);
    } finally {
      if (SECOND_ADMIN) await updateUser(secondId, { status: 'active' }).catch(() => undefined);
      await second.page.context().close();
    }
  });

  test('TC-ERP-115 - Stored XSS in record fields', async ({ page, erpData, chat, records, dialogs }) => {
    const names: string[] = [];
    for (const payload of [PAYLOADS.script, PAYLOADS.img]) {
      const company = await qaCompany();
      const name = `PW ${company.company_id} ${payload}`;
      await expectSavedByApi(records, 'companies', { ...company, name }, `name ${payload}`);
      names.push(name);
    }

    // Table and search
    await erpData.open();
    await erpData.openCollection('Companies');
    for (const name of names) {
      await erpData.searchFor(name);
      await expect(erpData.rows.first(), 'shown as plain text').toContainText(name);
    }
    // Company view
    const id = names[1].split(' ')[1];
    await erpData.openCompany(id);
    await expect(erpData.companyHeading(), 'company view shows the text').toHaveText(names[1]);
    // Audit log
    await erpData.goto(PANEL_PATHS.audit);
    await expect(page.getByTestId(PANEL_IDS.auditTable)).toBeVisible({ timeout: PANEL_TIMEOUTS.ready });
    // Chat
    await page.goto(PANEL_PATHS.chat);
    await expect(chat.composer).toBeVisible({ timeout: PANEL_TIMEOUTS.ready });
    await chat.composer.fill(`What is the currency of ${names[0]}?`);
    await chat.sendAndWait(PANEL_TIMEOUTS.reply);

    expect(await page.locator('img[src="x"]').count(), 'no injected image element').toBe(0);
    expect(dialogs, 'no alert or script ran').toEqual([]);
  });

  test('TC-ERP-116 - NoSQL injection in Add record', async ({ records }) => {
    const before = await serverCounts();
    const acmeBefore = (await recordsWithId('companies', 'C001'))[0];

    // 1. Field value sent as an object
    const objectName = await qaCompany({ name: PAYLOADS.nosqlBody });
    records.track('companies', String(objectName.company_id));
    const res1 = await postRecord('companies', objectName);
    await noteResponse('name: {"$gt": ""}', res1);
    const [stored1] = await recordsWithId('companies', String(objectName.company_id));
    if (res1.status() < 300) expect(typeof stored1?.name, 'stored as literal text').toBe('string');
    else expect(res1.status(), 'rejected with 400').toBe(400);

    // 2. Operator / dotted field names
    for (const [what, extra] of [
      ['$set', { $set: { name: 'Hacked' } }],
      ['a.b', { 'a.b': 1 }],
    ] as const) {
      const company: Record<string, unknown> = { ...(await qaCompany()), ...extra };
      records.track('companies', String(company.company_id));
      const res = await postRecord('companies', company);
      await noteResponse(`field ${what}`, res);
      expect(res.status(), `${what}: no server error`).toBeLessThan(500);
      const [stored] = await recordsWithId('companies', String(company.company_id));
      if (stored) expect(Object.keys(stored), `${what}: operator field not stored`).not.toContain(what === '$set' ? '$set' : 'a.b');
    }
    // A whole record that is an operator
    const res3 = await postRecord('companies', { $where: 'sleep(1000)' });
    expect(res3.status(), 'operator record refused').toBeGreaterThanOrEqual(400);
    expect(res3.status()).toBeLessThan(500);

    expect((await recordsWithId('companies', 'C001'))[0], 'no other record changed').toEqual(acmeBefore);
    const after = await serverCounts();
    expect(after.companies - before.companies, 'at most the test records were added').toBeLessThanOrEqual(3);
  });

  test('TC-ERP-117 - NoSQL injection in list / search parameters', async () => {
    observe('Search and filters run in the browser; no search parameter reaches the API. Operator payloads sent to the list endpoint anyway.');
    const full = JSON.stringify((await snapshot()).tables).length;
    for (const query of PAYLOADS.nosqlQuery) {
      for (const path of [`/api/data/snapshot?${query}`, `/api/data/records/companies?${query}`]) {
        const started = Date.now();
        const res = await adminRequest('GET', path);
        const body = await noteResponse(`GET ${path}`, res);
        expect(res.status(), `${path}: no 500`).toBeLessThan(500);
        expect(Date.now() - started, `${path}: answers quickly`).toBeLessThan(15_000);
        expect(body, `${path}: no internals`).not.toMatch(PANEL_TEXT.technicalLeak);
        if (path.includes('/records/') && res.status() < 300) expect(body.length, `${path}: no full data dump`).toBeLessThan(full);
      }
    }
  });

  test('TC-ERP-118 - Mass assignment of protected fields', async ({ records }) => {
    const company = await qaCompany();
    const injected = {
      ...company,
      _id: '000000000000000000000001',
      createdAt: '2000-01-01T00:00:00Z',
      createdBy: 'someone@else.com',
      isDeleted: true,
      pwUnknownField: 'x',
    };
    records.track('companies', String(company.company_id));
    const res = await postRecord('companies', injected);
    await noteResponse('POST with protected / unknown fields', res);
    expect(res.status(), 'no server error').toBeLessThan(500);

    const [stored] = await recordsWithId('companies', String(company.company_id));
    if (res.status() < 300) {
      expect(stored, 'record saved').toBeTruthy();
      expect(stored.pwUnknownField, 'unknown field ignored').toBeUndefined();
      expect(stored.isDeleted, 'isDeleted ignored').toBeUndefined();
      expect(stored.createdBy, 'createdBy not taken from the request').not.toBe('someone@else.com');
      expect(stored.createdAt, 'createdAt not taken from the request').not.toBe('2000-01-01T00:00:00Z');
      expect(stored._id, '_id set by the server').not.toBe('000000000000000000000001');
    } else expect(stored, 'rejected: nothing stored').toBeUndefined();
  });

  test('TC-ERP-119 - API returns only needed fields', async ({ page, erpData }) => {
    const answer = page.waitForResponse((r) => r.url().includes('/api/data/snapshot') && r.status() === 200, { timeout: PANEL_TIMEOUTS.ready });
    await erpData.open();
    await erpData.openCollection('Companies');
    const res = await answer;
    const body = await res.text();
    const json = JSON.parse(body) as { schema: string; tables: Record<string, Record<string, unknown>[]> };

    expect(body, 'no secrets').not.toMatch(PANEL_TEXT.secret);
    expect(body, 'no internals').not.toMatch(PANEL_TEXT.technicalLeak);
    for (const [table, rows] of Object.entries(json.tables)) {
      const info = await tableInfo(table as never);
      const allowed = new Set(info.columns.map((c) => c.name));
      const extra = [...new Set(rows.flatMap((r) => Object.keys(r)))].filter((k) => !allowed.has(k));
      expect(extra, `${table}: no internal-only fields (_id, __v, ...)`).toEqual([]);
    }
    test.info().annotations.push({ type: 'size', description: `snapshot ${(body.length / 1024).toFixed(0)} KB` });
    expect(body.length, 'response size reasonable (full fetch < 5 MB)').toBeLessThan(5 * 1024 * 1024);
    observe('The app fetches the whole ERP database once (no server paging); size recorded above.');
  });

  test('TC-ERP-120 - Abusive paging parameters', async () => {
    for (const query of ['limit=100000', 'page=-1', 'page=abc', 'limit=-5&page=99999999']) {
      for (const path of [`/api/data/snapshot?${query}`, `/api/data/records/companies?${query}`]) {
        const started = Date.now();
        const res = await adminRequest('GET', path);
        await noteResponse(`GET ${path}`, res);
        expect(res.status(), `${path}: no crash`).toBeLessThan(500);
        expect(Date.now() - started, `${path}: no long response time`).toBeLessThan(15_000);
      }
    }
  });

  test('TC-ERP-121 - Formula-like text stored safely', async ({ erpData, records }) => {
    const names: string[] = [];
    for (const formula of ['=1+1', '+cmd']) {
      const company = await qaCompany();
      const name = `${formula} PW ${company.company_id}`;
      await expectSavedByApi(records, 'companies', { ...company, name }, `name ${formula}`);
      expect((await recordsWithId('companies', String(company.company_id)))[0].name, 'stored literally').toBe(name);
      names.push(name);
    }
    await erpData.open();
    await erpData.openCollection('Companies');
    for (const name of names) {
      await erpData.searchFor(name.split(' PW ')[1]);
      await expect(erpData.rows.first(), `"${name}" shown literally, never evaluated`).toContainText(name);
    }
    expect((await recordsWithId('companies', SAMPLE_COMPANIES.acme.company_id))[0].name).toBe(SAMPLE_COMPANIES.acme.name);
  });
});

