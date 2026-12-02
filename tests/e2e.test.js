// End-to-end test: starts the real Express server on an in-memory database,
// calls the API directly, then drives the web app in a simulated browser (jsdom).
process.env.JWT_SECRET = 'test-secret';
const { JSDOM, VirtualConsole, ResourceLoader } = require('jsdom');
const { setDb } = require('../server/db');
const { MockDb } = require('./mock-mongo');
const { ensureSeed } = require('../server/seed-lib');
const { createApp } = require('../server/app');
const config = require('../server/config');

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
      headers: {
        'Content-Type': 'application/json',
        ...(o.token ? { Authorization: 'Bearer ' + o.token } : {}),
        ...(o.cookie ? { Cookie: o.cookie } : {}),
        ...(o.headers || {}),
      },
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
  r = await call('/api/auth/oauth/google/start');
  if (config.GOOGLE_CLIENT_ID && config.GOOGLE_CLIENT_SECRET) {
    const googleUrl = new URL(r.body.authorizationUrl);
    check(
      'API: Google OAuth start requests account selection and PKCE',
      r.status === 200 &&
        googleUrl.hostname === 'accounts.google.com' &&
        googleUrl.searchParams.get('prompt') === 'select_account' &&
        googleUrl.searchParams.get('code_challenge_method') === 'S256',
    );
  } else {
    check(
      'API: unconfigured Google OAuth reports setup requirement',
      r.status === 503 && r.body.error === 'oauth_not_configured',
    );
  }
  r = await call('/api/auth/providers');
  const appleConfigured = !!(
    config.APPLE_CLIENT_ID &&
    config.APPLE_TEAM_ID &&
    config.APPLE_KEY_ID &&
    config.APPLE_PRIVATE_KEY
  );
  check(
    'API: sign-in providers report which social logins are configured',
    r.status === 200 &&
      r.body.google === !!(config.GOOGLE_CLIENT_ID && config.GOOGLE_CLIENT_SECRET) &&
      r.body.apple === appleConfigured,
  );
  r = await call('/api/auth/login', { method: 'POST', body: { email: 'consultant@demo.com', password: 'nope' } });
  check('API: wrong password is rejected', r.status === 401 && r.body.remaining === 4);
  r = await call('/api/auth/login', { method: 'POST', body: { email: 'suspended@demo.com', password: 'Test@123' } });
  check('API: suspended user is blocked', r.status === 403);
  r = await call('/api/users', { token: userToken });
  check('API: user cannot list users', r.status === 403);
  r = await call('/api/ai/status');
  check('API: Nova Live status requires sign-in', r.status === 401);
  r = await call('/api/ai/complete', { method: 'POST', token: userToken, body: {} });
  check('API: Nova Live rejects an empty prompt', r.status === 400);
  if (!config.AI_API_KEY && !/localhost|127\.0\.0\.1/.test(config.AI_BASE_URL)) {
    r = await call('/api/ai/status', { token: userToken });
    check('API: Nova Live reports missing API key', r.status === 200 && r.body.enabled === false);
    r = await call('/api/ai/complete', { method: 'POST', token: userToken, body: { prompt: 'Hello' } });
    check('API: Nova Live is refused without an API key', r.status === 403 && r.body.error === 'not_configured');
  }
  r = await call('/api/data/changes', {
    method: 'POST',
    token: userToken,
    body: { verb: 'delete', deletes: { documents: ['INV-10006'] } },
  });
  check('API: user cannot change data', r.status === 403);
  r = await call('/api/data/records', {
    method: 'POST',
    token: userToken,
    body: { table: 'companies', record: { company_id: 'C031', name: 'Unauthorized' } },
  });
  check('API: user cannot create ERP records', r.status === 403);
  r = await call('/api/data/records/partners/CUST-NEW-01', { method: 'DELETE', token: userToken });
  check('API: user cannot delete ERP records', r.status === 403);
  r = await call('/api/data/snapshot', { token: userToken });
  check('API: snapshot returns 30 companies', r.status === 200 && r.body.tables.companies.length === 30);
  r = await call('/api/data/records', {
    method: 'POST',
    token: adminToken,
    body: { table: 'companies', record: { company_id: 'C001', name: 'Duplicate ID' } },
  });
  check('API: duplicate primary key is rejected', r.status === 409);
  const seededCustomer = await db.collection('partners').findOne({ company_id: 'C001', partner_type: 'Customer' });
  const duplicateCustomer = { ...seededCustomer, partner_id: 'CUST-INDEX-DUP' };
  delete duplicateCustomer._id;
  let duplicateIndexRejected = false;
  try {
    await db.collection('partners').insertOne(duplicateCustomer);
  } catch (error) {
    duplicateIndexRejected = error.code === 11000;
  }
  check(
    'DB: unique business-record index rejects duplicate rows with different IDs',
    duplicateIndexRejected && (await db.collection('partners').countDocuments({ partner_id: 'CUST-INDEX-DUP' })) === 0,
  );
  const otherCompanyCustomer = await db
    .collection('partners')
    .findOne({ company_id: 'C002', partner_type: 'Customer' });
  r = await call('/api/data/records', {
    method: 'POST',
    token: adminToken,
    body: {
      table: 'documents',
      record: {
        document_id: 'INV-CROSS-COMPANY',
        company_id: 'C001',
        doc_type: 'Invoice',
        partner_id: otherCompanyCustomer.partner_id,
      },
    },
  });
  check('API: invoice cannot reference another company customer', r.status === 400);
  const sameCompanyVendor = await db.collection('partners').findOne({ company_id: 'C001', partner_type: 'Vendor' });
  r = await call('/api/data/records', {
    method: 'POST',
    token: adminToken,
    body: {
      table: 'documents',
      record: {
        document_id: 'INV-TO-VENDOR',
        company_id: 'C001',
        doc_type: 'Invoice',
        partner_id: sameCompanyVendor.partner_id,
      },
    },
  });
  check('API: invoice cannot be linked to a vendor', r.status === 400 && !!r.body.fields.partner_id);
  r = await call('/api/data/records', {
    method: 'POST',
    token: adminToken,
    body: { table: 'payments', record: { payment_id: 'PAY-ORPHAN', company_id: 'C001', document_id: 'INV-MISSING' } },
  });
  check('API: payment must reference an existing invoice or bill', r.status === 400);
  r = await call('/api/data/records/fx_rates/USD', { method: 'DELETE', token: adminToken });
  check(
    'API: exchange rate used by companies cannot be deleted',
    r.status === 409 && !!(await db.collection('fx_rates').findOne({ currency: 'USD' })),
  );
  {
    const sample = await call('/api/data/snapshot', { token: adminToken });
    const t = sample.body.tables;
    const docIds = new Set(t.documents.map((x) => x.document_id));
    const accountIds = new Set(t.chart_of_accounts.map((x) => x.account_id));
    const partnerIds = new Set(t.partners.map((x) => x.partner_id));
    check(
      'DB: every payment, journal entry and document links to an existing record',
      Object.keys(t).length === 11 &&
        t.payments.every((x) => docIds.has(x.document_id)) &&
        t.journal_entries.every((x) => accountIds.has(x.account_id)) &&
        t.documents.every((x) => partnerIds.has(x.partner_id)),
    );
  }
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
  const oauthCookie = 'erp_oauth_ticket=oauth-onboarding-test';
  await db.collection('auth_oauth_tickets').insertOne({
    ticket: 'oauth-onboarding-test',
    type: 'signup',
    provider: 'google',
    subject: 'verified-google-subject',
    email: 'oauth-user@demo.com',
    name: 'Verified OAuth User',
    expiresAt: new Date(Date.now() + 5 * 60 * 1000),
  });
  r = await call('/api/auth/oauth/pending', { cookie: oauthCookie });
  check(
    'API: OAuth signup exposes only the verified profile',
    r.status === 200 &&
      r.body.type === 'signup' &&
      r.body.profile.email === 'oauth-user@demo.com' &&
      r.body.profile.provider === 'google',
  );
  r = await call('/api/auth/oauth/complete', {
    method: 'POST',
    cookie: oauthCookie,
    body: { name: 'OAuth User', password: 'short', confirmPassword: 'short' },
  });
  check('API: OAuth enrollment rejects weak passwords', r.status === 400 && !!r.body.fields.password);
  r = await call('/api/auth/oauth/complete', {
    method: 'POST',
    cookie: oauthCookie,
    body: { name: 'OAuth User', password: 'OAuthPass123', confirmPassword: 'OAuthPass123' },
  });
  const oauthUser = await db.collection('users').findOne({ email: 'oauth-user@demo.com' });
  check(
    'API: OAuth enrollment stores a password-backed email account',
    r.status === 201 &&
      oauthUser &&
      oauthUser.provider === 'email' &&
      oauthUser.googleSub === 'verified-google-subject' &&
      oauthUser.passwordHash &&
      oauthUser.passwordHash !== 'OAuthPass123',
  );
  r = await call('/api/auth/login', {
    method: 'POST',
    body: { email: 'oauth-user@demo.com', password: 'OAuthPass123' },
  });
  check(
    'API: OAuth-enrolled account can sign in with email and password',
    r.status === 200 && r.body.user.id === oauthUser.id,
  );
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
  check(
    'UI: Apple button is shown only when Apple sign-in is configured',
    !!tid('btn-apple') === appleConfigured && !!tid('input-email'),
  );
  tid('input-email').value = 'admin@demo.com';
  submit(tid('login-form'));
  await waitFor(() => !!tid('input-password'));
  tid('input-password').value = 'Admin@123';
  submit(tid('password-form'));
  check('UI: admin console opens', await waitFor(() => !!tid('admin-layout')));
  check('UI: dashboard shows 30 companies', tid('adm-stat-companies').textContent === '30');
  check(
    'UI: dashboard replaces raw ERP collection lists with live AI signals',
    !!tid('adm-ai-dashboard') &&
      !tid('adm-table-sizes') &&
      d.querySelectorAll('[data-testid="adm-table-size"]').length === 0 &&
      d.querySelectorAll('[data-testid="adm-ai-signal"]').length === 3 &&
      Number(tid('adm-stat-ai-signals').textContent) > 0,
  );
  click(tid('adm-ai-briefing-action'));
  const briefingReady = await waitFor(() => !!tid('page-home') && !!tid('input-message'));
  check(
    'UI: AI briefing action opens chat with a useful prompt',
    briefingReady && tid('input-message').value.toLowerCase().includes('executive briefing'),
  );
  w.location.hash = '#admin';
  await waitFor(() => !!tid('adm-ai-dashboard'));
  w.location.hash = '#admin-database';
  await waitFor(() => !!tid('adm-collection-cards'));
  const companiesCard = Array.from(d.querySelectorAll('[data-testid="adm-collection-card"]')).find(
    (el) => el.dataset.value === 'companies',
  );
  check(
    'UI: ERP Data lists Companies only as a collection card',
    tid('admin-nav-database').textContent.trim() === 'ERP Data' &&
      !tid('adm-company-grid') &&
      d.querySelectorAll('[data-testid="adm-company-card"]').length === 0 &&
      d.querySelectorAll('[data-testid="adm-collection-card"]').length === 11 &&
      !!companiesCard &&
      companiesCard.textContent.includes('30'),
  );
  click(companiesCard);
  await waitFor(() => !!tid('adm-db-grid'));
  check(
    'UI: Companies collection lists every company with an Open action',
    tid('adm-db-table-name').textContent === 'Companies' &&
      tid('adm-db-row-count').textContent === '30 records' &&
      d.querySelectorAll('[data-testid="adm-company-open"]').length === 25,
  );
  const firstCompany = d.querySelector('[data-testid="adm-company-open"]');
  const firstCompanyId = firstCompany.dataset.id;
  click(firstCompany);
  await waitFor(() => !!tid('adm-company-sections'));
  check(
    'UI: company view shows every collection card',
    d.querySelectorAll('[data-testid="adm-company-section"]').length === 10,
  );
  const customersSection = Array.from(d.querySelectorAll('[data-testid="adm-company-section"]')).find(
    (el) => el.dataset.value === 'partners',
  );
  click(customersSection);
  await waitFor(() => !!tid('adm-btn-add-record') && !!tid('adm-db-grid'));
  check(
    'UI: collection records are scoped to the selected company',
    tid('adm-db-table-name').textContent === 'Business Partners' &&
      d.querySelectorAll('[data-testid="adm-db-row"]').length > 0 &&
      Array.from(d.querySelectorAll('[data-testid="adm-db-row"]')).every(
        (row) => row.children[1].textContent === firstCompanyId,
      ),
  );
  click(tid('adm-btn-add-record'));
  await waitFor(() => !!d.querySelector('[data-form="x-erp-record"]'));
  const customerForm = d.querySelector('[data-form="x-erp-record"]');
  customerForm.elements.partner_id.value = 'CUST-NEW-01';
  customerForm.elements.partner_type.value = 'Customer';
  customerForm.elements.name.value = 'New Customer';
  submit(customerForm);
  const customerSaved = await waitFor(() => !d.querySelector('[data-form="x-erp-record"]'));
  const createdCustomer = await db.collection('partners').findOne({
    partner_id: 'CUST-NEW-01',
    company_id: firstCompanyId,
  });
  check('UI: new company record is saved to MongoDB', customerSaved && !!createdCustomer);
  r = await call('/api/data/records', {
    method: 'POST',
    token: adminToken,
    body: {
      table: 'partners',
      record: { partner_id: 'CUST-NEW-02', company_id: firstCompanyId, partner_type: 'Customer', name: 'New Customer' },
    },
  });
  check('API: identical business record is rejected', r.status === 409);
  r = await call('/api/data/records', {
    method: 'POST',
    token: adminToken,
    body: {
      table: 'documents',
      record: { document_id: 'INV-NEW-01', company_id: firstCompanyId, doc_type: 'Invoice', partner_id: 'CUST-NEW-01' },
    },
  });
  check('API: record links to a customer in the same company', r.status === 201);
  const deleteCustomer = Array.from(d.querySelectorAll('[data-testid="adm-db-delete"]')).find(
    (button) => button.dataset.id === 'CUST-NEW-01',
  );
  check('UI: record row has a delete action', !!deleteCustomer);
  click(deleteCustomer);
  check('UI: record deletion asks for confirmation', !!tid('btn-confirm'));
  click(tid('btn-confirm'));
  const customerRemoved = await waitFor(
    () =>
      !Array.from(d.querySelectorAll('[data-testid="adm-db-delete"]')).some(
        (button) => button.dataset.id === 'CUST-NEW-01',
      ),
  );
  check(
    'UI: deleting a customer removes it and dependent invoices from MongoDB',
    customerRemoved &&
      !(await db.collection('partners').findOne({ partner_id: 'CUST-NEW-01' })) &&
      !(await db.collection('documents').findOne({ document_id: 'INV-NEW-01' })),
  );
  click(tid('adm-company-back'));
  await waitFor(() => !!tid('adm-company-sections'));
  click(tid('adm-company-back'));
  check(
    'UI: back from a company returns to the Companies collection',
    await waitFor(() => !!tid('adm-db-grid') && tid('adm-db-table-name').textContent === 'Companies'),
  );
  click(tid('adm-company-back'));
  check('UI: back from Companies returns to the collection cards', await waitFor(() => !!tid('adm-collection-cards')));
  w.location.hash = '#new';
  await waitFor(() => !!tid('page-home'));
  let m = await ask('delete invoice INV-10005');
  check('UI: admin delete asks for confirmation', !!m.querySelector('[data-testid="btn-confirm-write"]'));
  click(m.querySelector('[data-testid="btn-confirm-write"]'));
  await waitFor(() => !!tid('write-done'));
  check('DB: invoice deleted in MongoDB', !(await db.collection('documents').findOne({ document_id: 'INV-10005' })));
  check('DB: audit log records db_delete', !!(await db.collection('audit_log').findOne({ action: 'db_delete' })));
  m = await ask('delete company C010');
  click(m.querySelector('[data-testid="btn-confirm-write"]'));
  await waitFor(() => d.querySelectorAll('[data-testid="write-done"]').length === 2);
  check(
    'DB: company and related rows deleted',
    (await db.collection('companies').countDocuments({ company_id: 'C010' })) === 0 &&
      (await db.collection('partners').countDocuments({ company_id: 'C010' })) === 0,
  );
  m = await ask('mark INV-10010 as paid');
  click(m.querySelector('[data-testid="btn-confirm-write"]'));
  await waitFor(() => d.querySelectorAll('[data-testid="write-done"]').length === 3);
  check(
    'DB: invoice status updated',
    (await db.collection('documents').findOne({ document_id: 'INV-10010' })).status === 'Paid',
  );

  click(tid('btn-user-menu'));
  await sleep(50);
  click(tid('menu-logout'));
  check('UI: logout returns to sign-in', await waitFor(() => !!tid('page-login')));
  tid('input-email').value = 'consultant@demo.com';
  submit(tid('login-form'));
  await waitFor(() => !!tid('input-password'));
  tid('input-password').value = 'Test@123';
  submit(tid('password-form'));
  check('UI: email user lands on chat home', await waitFor(() => !!tid('page-home')));
  check('UI: user role shown', tid('user-role').textContent === 'User');
  m = await ask('delete invoice INV-10007');
  check('UI: user delete is denied', m.dataset.answerKind === 'db-denied');
  m = await ask('list customers of Globex Retail');
  check('UI: user can read the database', m.querySelectorAll('tbody tr').length === 8);
  check(
    'UI: deleted company is gone for other users',
    (await ask('show company C010')).dataset.answerKind !== 'db' || !last().textContent.includes('C010'),
  );

  // ---- Nova interface: charts, reasoning steps, canvas, settings filter, palette ----
  // The previous answer is a long table that may still be streaming; wait until Nova is idle.
  await waitFor(() => !tid('btn-stop'), 60000);
  check('UI: Nova uses the aurora style by default', d.documentElement.dataset.nova === 'aurora');
  m = await ask('revenue by industry');
  check(
    'UI: data answer is charted with the table hidden behind a toggle',
    !!m.querySelector('[data-testid="nova-chart"]') &&
      m.querySelectorAll('.nc-bar').length >= 2 &&
      m.querySelector('[data-testid="answer-text"]').classList.contains('hide-table'),
  );
  check(
    'UI: reasoning steps finish with SQL and Run again',
    m.querySelectorAll('[data-testid="nova-step"][data-state="done"]').length === 4 &&
      !!m.querySelector('[data-testid="answer-sql"]') &&
      !!m.querySelector('[data-testid="btn-nova-rerun"]'),
  );
  click(m.querySelector('[data-testid="btn-nova-rerun"]'));
  check(
    'UI: Run again re-runs the query',
    await waitFor(() => /re-run/.test(last().querySelector('summary').textContent)),
  );
  click(last().querySelector('[data-testid="btn-view-table"]'));
  check(
    'UI: table view shows the rows instead of the chart',
    await waitFor(
      () =>
        last().querySelector('[data-testid="nova-chart"]').dataset.view === 'table' &&
        !last().querySelector('[data-testid="answer-text"]').classList.contains('hide-table'),
    ),
  );
  click(last().querySelector('[data-testid="btn-open-canvas"]'));
  check(
    'UI: canvas opens with the full result',
    await waitFor(() => !!tid('nova-canvas') && d.querySelectorAll('[data-testid="canvas-row"]').length >= 2),
  );
  const canvasFilter = tid('canvas-filter');
  canvasFilter.value = 'zzz-no-match';
  canvasFilter.dispatchEvent(new w.Event('input', { bubbles: true }));
  check('UI: canvas filter narrows the rows', d.querySelectorAll('[data-testid="canvas-row"]').length === 0);
  canvasFilter.value = '';
  canvasFilter.dispatchEvent(new w.Event('input', { bubbles: true }));
  click(tid('btn-canvas-close'));
  check('UI: canvas closes', await waitFor(() => !tid('nova-canvas')));

  click(tid('btn-nova-settings'));
  await waitFor(() => !!tid('popover-nova'));
  click(tid('nova-style-neon'));
  check('UI: Nova settings switch the interface style', await waitFor(() => d.documentElement.dataset.nova === 'neon'));
  click(tid('nova-feature-charts'));
  check(
    'UI: turning off charts removes them',
    await waitFor(() => !last().querySelector('[data-testid="nova-chart"]') && !!tid('popover-nova')),
  );
  click(tid('nova-feature-charts'));
  click(tid('nova-style-aurora'));
  await waitFor(() => d.documentElement.dataset.nova === 'aurora');

  const composerInput = tid('input-message');
  composerInput.value = 'revenue for #glob';
  composerInput.setSelectionRange(composerInput.value.length, composerInput.value.length);
  composerInput.dispatchEvent(new w.Event('input', { bubbles: true }));
  const mention = await waitFor(() => !!tid('company-mention-item'));
  if (mention) click(tid('company-mention-item'));
  check('UI: #company mention inserts the company name', mention && /Globex Retail/.test(tid('input-message').value));
  check('UI: palette button is shown', !!tid('btn-open-palette'));
  tid('input-message').value = '';
  tid('input-message').dispatchEvent(new w.Event('input', { bubbles: true }));
  m = await ask('Hi, whats the weather today in Chennai?');
  check(
    'UI: live questions on Nova Local explain that Nova Live web search is needed',
    m.dataset.answerKind === 'info' && /Nova Live/.test(m.textContent),
  );
  await db.collection('auth_oauth_tickets').insertOne({
    ticket: 'oauth-ui-enrollment-test',
    type: 'signup',
    provider: 'apple',
    subject: 'verified-apple-subject',
    email: 'oauth-ui-user@demo.com',
    name: 'OAuth UI User',
    expiresAt: new Date(Date.now() + 5 * 60 * 1000),
  });
  const enrollmentDom = await JSDOM.fromURL(base + '/?oauth=complete', {
    runScripts: 'dangerously',
    resources: new Loader(),
    pretendToBeVisual: true,
    virtualConsole: vc,
    beforeParse(enrollmentWindow) {
      enrollmentWindow.document.cookie = 'erp_oauth_ticket=oauth-ui-enrollment-test';
      enrollmentWindow.fetch = (url, options = {}) => {
        const headers = { ...(options.headers || {}) };
        if (enrollmentWindow.document.cookie) headers.Cookie = enrollmentWindow.document.cookie;
        return fetch(new URL(url, base), { ...options, headers });
      };
      enrollmentWindow.matchMedia = () => ({ matches: true, addEventListener() {}, removeEventListener() {} });
      enrollmentWindow.HTMLElement.prototype.scrollIntoView = function () {};
    },
  });
  const enrollmentWindow = enrollmentDom.window;
  const enrollmentDocument = enrollmentWindow.document;
  const oauthPage = (testId) => enrollmentDocument.querySelector('[data-testid="' + testId + '"]');
  check(
    'UI: OAuth callback opens verified-profile password enrollment',
    await waitFor(() => !!oauthPage('page-oauth-signup')),
  );
  const oauthForm = enrollmentDocument.querySelector('[data-form="oauth-signup"]');
  oauthForm.elements.name.value = 'OAuth UI User';
  oauthForm.elements.password.value = 'ApplePass123';
  oauthForm.elements.confirmPassword.value = 'ApplePass123';
  oauthForm.dispatchEvent(new enrollmentWindow.Event('submit', { bubbles: true, cancelable: true }));
  check(
    'UI: OAuth enrollment creates MongoDB account and signs in',
    (await waitFor(() => !!oauthPage('page-home'))) &&
      !!(await db.collection('users').findOne({ email: 'oauth-ui-user@demo.com', appleSub: 'verified-apple-subject' })),
  );
  enrollmentWindow.close();
  r = await call('/api/data/records/companies/C030', { method: 'DELETE', token: adminToken });
  const companyChildren = [
    'erp_modules',
    'chart_of_accounts',
    'partners',
    'items',
    'documents',
    'payments',
    'journal_entries',
    'financial_statements',
    'budgets',
  ];
  check(
    'API: deleting a company cascades to its dependent ERP records',
    r.status === 200 &&
      r.body.deleted.documents > 0 &&
      r.body.deleted.payments > 0 &&
      (await db.collection('companies').countDocuments({ company_id: 'C030' })) === 0 &&
      (
        await Promise.all(companyChildren.map((table) => db.collection(table).countDocuments({ company_id: 'C030' })))
      ).every((count) => count === 0),
  );

  server.close();
  console.log(failures ? `\n${failures} check(s) failed` : '\nAll checks passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
