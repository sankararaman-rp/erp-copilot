// End-to-end test: starts the real Express server on an in-memory database,
// calls the API directly, then drives the web app in a simulated browser (jsdom).
process.env.JWT_SECRET = 'test-secret';
const { JSDOM, VirtualConsole, ResourceLoader } = require('jsdom');
const { setDb } = require('../server/db');
const { MockDb } = require('./mock-mongo');
const { ensureSeed } = require('../server/seed-lib');
const { createApp } = require('../server/app');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (name, cond) => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name);
  if (!cond) failures++;
};
const waitFor = async (fn, ms = 20000) => {
  for (let i = 0; i < ms / 100; i++) {
    if (fn()) return true;
    await sleep(100);
  }
  return false;
};

(async () => {
  const db = new MockDb();
  setDb(db);
  await ensureSeed(db);
  const server = createApp().listen(0);
  const base = 'http://127.0.0.1:' + server.address().port;
  const call = async (path, o = {}) => {
    const r = await fetch(base + path, {
      method: o.method || 'GET',
      headers: { 'Content-Type': 'application/json', ...(o.token ? { Authorization: 'Bearer ' + o.token } : {}) },
      body: o.body ? JSON.stringify(o.body) : undefined,
    });
    return { status: r.status, body: await r.json().catch(() => null) };
  };

  // ---- API ----
  let r = await call('/api/auth/login', { method: 'POST', body: { email: 'admin@demo.com', password: 'Admin@123' } });
  check('API: admin signs in', r.status === 200 && !!r.body.token);
  const adminToken = r.body.token;
  r = await call('/api/auth/login', { method: 'POST', body: { email: 'consultant@demo.com', password: 'Test@123' } });
  const userToken = r.body.token;
  check('API: user signs in', !!userToken);
  r = await call('/api/auth/login', { method: 'POST', body: { email: 'consultant@demo.com', password: 'nope' } });
  check('API: wrong password is rejected', r.status === 401 && r.body.remaining === 4);
  r = await call('/api/auth/login', { method: 'POST', body: { email: 'suspended@demo.com', password: 'Test@123' } });
  check('API: suspended user is blocked', r.status === 403);
  r = await call('/api/users', { token: userToken });
  check('API: user cannot list users', r.status === 403);
  r = await call('/api/data/changes', {
    method: 'POST',
    token: userToken,
    body: { verb: 'delete', deletes: { invoices: ['INV-10006'] } },
  });
  check('API: user cannot change data', r.status === 403);
  r = await call('/api/data/records', {
    method: 'POST',
    token: userToken,
    body: { table: 'companies', record: { company_id: 'C031', name: 'Unauthorized' } },
  });
  check('API: user cannot create ERP records', r.status === 403);
  r = await call('/api/data/snapshot', { token: userToken });
  check('API: snapshot returns 30 companies', r.status === 200 && r.body.tables.companies.length === 30);
  const otherCompanyCustomer = await db.collection('customers').findOne({ company_id: 'C002' });
  r = await call('/api/data/records', {
    method: 'POST',
    token: adminToken,
    body: {
      table: 'invoices',
      record: { invoice_id: 'INV-CROSS-COMPANY', company_id: 'C001', customer_id: otherCompanyCustomer.customer_id },
    },
  });
  check('API: invoice cannot reference another company customer', r.status === 400);
  r = await call('/api/users', {
    method: 'POST',
    token: adminToken,
    body: { name: 'QA Tester', email: 'qa@demo.com', role: 'user', provider: 'email', password: 'short' },
  });
  check('API: weak password rejected', r.status === 400 && !!r.body.fields.password);
  r = await call('/api/users', {
    method: 'POST',
    token: adminToken,
    body: { name: 'QA Tester', email: 'qa@demo.com', role: 'user', provider: 'email', password: 'Qa@12345' },
  });
  check('API: admin creates user', r.status === 201);
  r = await call('/api/users/u-admin', { method: 'PATCH', token: adminToken, body: { role: 'user' } });
  check('API: admin cannot demote self', r.status === 400);

  // ---- Browser ----
  class Loader extends ResourceLoader {
    fetch(url, o) {
      return url.startsWith(base) ? super.fetch(url, o) : null;
    }
  }
  const vc = new VirtualConsole();
  vc.on('jsdomError', (e) => console.log('PAGE ERROR', e.message.slice(0, 200)));
  const dom = await JSDOM.fromURL(base + '/', {
    runScripts: 'dangerously',
    resources: new Loader(),
    pretendToBeVisual: true,
    virtualConsole: vc,
    beforeParse(w) {
      w.fetch = (u, o) => fetch(new URL(u, base), o);
      w.matchMedia = () => ({ matches: true, addEventListener() {}, removeEventListener() {} });
      w.HTMLElement.prototype.scrollIntoView = function () {};
    },
  });
  const w = dom.window,
    d = w.document;
  const tid = (t) => d.querySelector('[data-testid="' + t + '"]');
  const submit = (f) => f.dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true }));
  const click = (el) => el.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  const last = () => {
    const m = d.querySelectorAll('[data-testid="message-assistant"]');
    return m[m.length - 1];
  };
  const ask = async (q) => {
    const n = d.querySelectorAll('[data-testid="message-assistant"]').length;
    const ta = tid('input-message');
    ta.value = q;
    ta.dispatchEvent(new w.Event('input', { bubbles: true }));
    submit(tid('composer'));
    await waitFor(
      () =>
        d.querySelectorAll('[data-testid="message-assistant"]').length > n &&
        ['done', 'error'].includes(last().dataset.status),
    );
    return last();
  };

  check('UI: login page loads', await waitFor(() => !!tid('page-login')));
  tid('input-email').value = 'admin@demo.com';
  submit(tid('login-form'));
  await waitFor(() => !!tid('input-password'));
  tid('input-password').value = 'Admin@123';
  submit(tid('password-form'));
  check('UI: admin console opens', await waitFor(() => !!tid('admin-layout')));
  check('UI: dashboard shows 30 companies', tid('adm-stat-companies').textContent === '30');
  w.location.hash = '#admin-database';
  await waitFor(() => !!tid('adm-company-grid'));
  check(
    'UI: ERP Data shows company cards',
    tid('admin-nav-database').textContent.trim() === 'ERP Data' &&
      d.querySelectorAll('[data-testid="adm-company-card"]').length === 30,
  );
  const firstCompany = d.querySelector('[data-testid="adm-company-card"]');
  const firstCompanyId = firstCompany.dataset.id;
  click(firstCompany);
  await waitFor(() => !!tid('adm-company-sections'));
  const customersSection = Array.from(d.querySelectorAll('[data-testid="adm-company-section"]')).find(
    (el) => el.dataset.value === 'customers',
  );
  click(customersSection);
  await waitFor(() => !!tid('adm-btn-add-record'));
  click(tid('adm-btn-add-record'));
  await waitFor(() => !!d.querySelector('[data-form="x-erp-record"]'));
  const customerForm = d.querySelector('[data-form="x-erp-record"]');
  customerForm.elements.customer_id.value = 'CUST-NEW-01';
  customerForm.elements.name.value = 'New Customer';
  submit(customerForm);
  const customerSaved = await waitFor(() => !d.querySelector('[data-form="x-erp-record"]'));
  const createdCustomer = await db.collection('customers').findOne({
    customer_id: 'CUST-NEW-01',
    company_id: firstCompanyId,
  });
  check('UI: new company record is saved to MongoDB', customerSaved && !!createdCustomer);
  click(tid('adm-company-back'));
  await waitFor(() => !!tid('adm-company-sections'));
  click(tid('adm-company-back'));
  await waitFor(() => !!tid('adm-company-grid'));
  w.location.hash = '#new';
  await waitFor(() => !!tid('page-home'));
  let m = await ask('delete invoice INV-10005');
  check('UI: admin delete asks for confirmation', !!m.querySelector('[data-testid="btn-confirm-write"]'));
  click(m.querySelector('[data-testid="btn-confirm-write"]'));
  await waitFor(() => !!tid('write-done'));
  check('DB: invoice deleted in MongoDB', !(await db.collection('invoices').findOne({ invoice_id: 'INV-10005' })));
  check('DB: audit log records db_delete', !!(await db.collection('audit_log').findOne({ action: 'db_delete' })));
  m = await ask('delete company C010');
  click(m.querySelector('[data-testid="btn-confirm-write"]'));
  await waitFor(() => d.querySelectorAll('[data-testid="write-done"]').length === 2);
  check(
    'DB: company and related rows deleted',
    (await db.collection('companies').countDocuments({ company_id: 'C010' })) === 0 &&
      (await db.collection('customers').countDocuments({ company_id: 'C010' })) === 0,
  );
  m = await ask('mark INV-10010 as paid');
  click(m.querySelector('[data-testid="btn-confirm-write"]'));
  await waitFor(() => d.querySelectorAll('[data-testid="write-done"]').length === 3);
  check(
    'DB: invoice status updated',
    (await db.collection('invoices').findOne({ invoice_id: 'INV-10010' })).status === 'Paid',
  );

  click(tid('btn-user-menu'));
  await sleep(50);
  click(tid('menu-logout'));
  check('UI: logout returns to sign-in', await waitFor(() => !!tid('page-login')));
  click(tid('btn-google'));
  await waitFor(() => !!d.querySelector('[data-testid="sso-account"]'));
  click(d.querySelector('[data-testid="sso-account"]'));
  check('UI: Google user lands on chat home', await waitFor(() => !!tid('page-home')));
  check('UI: user role shown', tid('user-role').textContent === 'User');
  m = await ask('delete invoice INV-10007');
  check('UI: user delete is denied', m.dataset.answerKind === 'db-denied');
  m = await ask('list customers of Globex Retail');
  check('UI: user can read the database', m.querySelectorAll('tbody tr').length === 8);
  check(
    'UI: deleted company is gone for other users',
    (await ask('show company C010')).dataset.answerKind !== 'db' || !last().textContent.includes('C010'),
  );

  server.close();
  console.log(failures ? `\n${failures} check(s) failed` : '\nAll checks passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
