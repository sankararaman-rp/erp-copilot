/**
 * Admin console > ERP Data (#admin-database), Audit log (#admin-audit) and Settings (#admin-settings),
 * plus the checks common to all three - selectors, paths, texts, seed data and limits.
 * Taken from the live app (https://erp-consultant-copilot.onrender.com/, js/app.js).
 *
 * How these panels work (matters for what the tests can check):
 *   ERP Data
 *     - The whole ERP database comes from GET /api/data/snapshot ({ schema, tables }) and is loaded into
 *       an SQL engine IN THE BROWSER. Cards, counts, search and paging are SQL queries in the browser:
 *       searching or paging makes NO request.
 *     - Opening #admin-database (hash change) reloads the snapshot; a full page load loads it after sign-in.
 *     - Search: every column, CAST(col AS TEXT) LIKE '%term%' (term trimmed). Page size 25.
 *     - Which collection / company / page is open is NOT in the URL (the hash stays #admin-database).
 *     - Add record  -> POST   /api/data/records            { table, record }   (field errors: body.fields)
 *       Delete      -> DELETE /api/data/records/:table/:id  (dependent records are deleted too)
 *       The form has one input per column (data-testid erp-record-field-<column>); foreign keys are
 *       <select>s of existing records; DATE columns are date inputs, numbers are number inputs.
 *   Audit log
 *     - Events come from GET /api/admin/audit (newest first). Search (actor + detail) and the action
 *       filter run in the browser. The table shows at most the first 200 matching rows; the count label
 *       counts every match.
 *     - Export CSV builds the file in the browser (Time,Actor,Role,Action,Detail, ISO times, every field
 *       quoted) from ALL loaded events. Outside claude.ai the app has no download capability, so the file
 *       is copied to the clipboard instead (see exports.ts).
 *   Settings
 *     - Toggles save at once: PUT /api/admin/policy { <key>: true|false } -> { policy }. On failure the
 *       toggle flips back and an error toast is shown. Keys: allowLive, allowUploads, allowAgentCreate.
 *     - Export current data as SQL: built in the browser from the snapshot (like Export CSV: clipboard).
 *     - Restore sample ERP data: confirm dialog, then POST /api/admin/restore-db (MongoDB, all users).
 *
 * Where the test-case sheet expects something this app cannot do or show (no MongoDB shell, no file
 * download outside claude.ai, no upload API ...), the test checks every part that applies through the
 * nearest equivalent (API, snapshot, clipboard) and records the rest as an observation in the report.
 */

/** Areas, each a folder under tests/. */
export const AREAS = ['admin-common', 'erp-data', 'audit-log', 'settings'] as const;
export type Area = (typeof AREAS)[number];

/** Test categories (one folder each under tests/<area>/), in the order of the test-case sheet. */
export const CATEGORIES: Record<Area, readonly string[]> = {
  'admin-common': ['navigation', 'theme', 'session', 'access-control', 'compatibility', 'performance-ui'],
  'erp-data': [
    'collections-page',
    'records-view',
    'search',
    'pagination',
    'company-drill-down',
    'add-record-companies',
    'add-record-other',
    'data-integrity',
    'security',
    'performance-accessibility',
  ],
  'audit-log': ['event-list', 'event-logging', 'search', 'action-filter', 'export-csv', 'security', 'performance-ui'],
  settings: [
    'page',
    'permission-toggles',
    'allow-live-ai',
    'allow-uploads',
    'allow-agent-creation',
    'settings-security',
    'export-sql',
    'restore-data',
  ],
};

/** Area and category of a spec file, from its folders. */
export function categoryOf(specFile: string): { area: Area; category: string } {
  const path = specFile.replace(/\\/g, '/');
  const area = AREAS.find((a) => path.includes(`/tests/${a}/`)) ?? 'admin-common';
  const category = CATEGORIES[area].find((c) => path.includes(`/${area}/${c}/`)) ?? CATEGORIES[area][0];
  return { area, category };
}

/** Where a category's screenshots go, and their file-name prefix. */
export function resultsFor(specFile: string): { folder: string; prefix: string } {
  const { area, category } = categoryOf(specFile);
  return { folder: `test-results/${area}/${category}`, prefix: `test-case-${area}-${category}` };
}

export const PANEL_PATHS = {
  dashboard: '/#admin',
  users: '/#admin-users',
  agents: '/#admin-agents',
  erpData: '/#admin-database',
  audit: '/#admin-audit',
  settings: '/#admin-settings',
  chat: '/#new',
  workspaceAgents: '/#agents',
  createAgent: '/#create-agent',
  knowledge: '/#knowledge',
  login: '/#login',
};

/** The three panels under test: sidebar item, hash, page title. */
export const PANELS = [
  { key: 'database', label: 'ERP Data', hash: '#admin-database', path: PANEL_PATHS.erpData, title: 'ERP Data' },
  { key: 'audit', label: 'Audit log', hash: '#admin-audit', path: PANEL_PATHS.audit, title: 'Audit log' },
  { key: 'settings', label: 'Settings', hash: '#admin-settings', path: PANEL_PATHS.settings, title: 'Settings' },
] as const;
export type Panel = (typeof PANELS)[number];

export const STORAGE = {
  /** Signed-in session: { userId, email, token, remember, provider, at }. */
  session: 'erp-copilot-session',
  /** Workspace state (settings incl. theme, agents, docs, chats, ...). */
  workspace: 'erp-copilot-v2',
};

export const PANEL_IDS = {
  // Admin console frame
  layout: 'admin-layout',
  nav: 'admin-nav',
  navItem: (key: string) => `admin-nav-${key}`,
  main: 'admin-main',
  pageTitle: 'page-title',
  adminName: 'admin-name',
  roleBadge: 'user-role',
  logout: 'admin-logout',
  openChat: 'admin-open-chat',
  theme: 'btn-theme',
  toasts: 'toast-container',
  toastSuccess: 'toast-success',
  toastError: 'toast-error',
  toastMessage: 'toast-message',
  accessDenied: 'page-access-denied',
  loginPage: 'page-login',
  loginEmail: 'input-email',

  // Confirm dialog
  confirmModal: 'modal-confirm',
  modalTitle: 'modal-title',
  modalMessage: 'modal-message',
  confirm: 'btn-confirm',
  cancel: 'btn-cancel',
  modalClose: 'btn-modal-close',

  // ERP Data - card grid
  collectionCards: 'adm-collection-cards',
  collectionCard: 'adm-collection-card',
  // ERP Data - records view
  back: 'adm-company-back',
  tableName: 'adm-db-table-name',
  addRecord: 'adm-btn-add-record',
  search: 'adm-db-search',
  rowCount: 'adm-db-row-count',
  prev: 'adm-db-prev',
  next: 'adm-db-next',
  pageLabel: 'adm-db-page',
  grid: 'adm-db-grid',
  row: 'adm-db-row',
  empty: 'adm-db-empty',
  openCompany: 'adm-company-open',
  deleteRecord: 'adm-db-delete',
  // ERP Data - company view
  companySections: 'adm-company-sections',
  companySection: 'adm-company-section',
  deleteCompany: 'adm-delete-company',
  // ERP Data - Add record form
  recordModal: 'modal-x-erp-record',
  recordField: (column: string) => `erp-record-field-${column}`,
  recordError: (column: string) => `erp-record-error-${column}`,
  saveRecord: 'adm-btn-save-record',

  // Audit log
  auditSearch: 'adm-audit-search',
  auditAction: 'adm-audit-action',
  auditCount: 'adm-audit-count',
  exportAudit: 'adm-btn-export-audit',
  auditTable: 'adm-audit-table',
  auditRow: 'adm-audit-row',
  auditEmpty: 'adm-audit-empty',

  // Settings
  policySwitch: (key: PolicyKey) => `adm-switch-${key}`,
  exportSql: 'adm-btn-export-sql',
  restoreDb: 'adm-btn-restore-db',
  resetData: 'adm-btn-reset-data',

  // Workspace (normal user) - what the permissions change
  composer: 'input-message',
  send: 'btn-send',
  assistantMessage: 'message-assistant',
  userMenu: 'btn-user-menu',
  modelPicker: 'btn-model-picker',
  modelName: 'model-name',
  modelLocal: 'model-local',
  modelLive: 'model-live',
  navAdminConsole: 'nav-admin-console',
  agentsPage: 'page-agents',
  newAgent: 'btn-new-agent',
  cardNewAgent: 'card-new-agent',
  createFirstAgent: 'btn-create-first-agent',
  builderPage: 'page-builder',
  dropzone: 'dropzone',
  fileInput: 'input-file',
  pasteForm: 'paste-form',
  docTitle: 'input-doc-title',
  docContent: 'input-doc-content',
  addDoc: 'btn-add-doc',
  uploadsDisabled: 'uploads-disabled',
  uploadAgent: 'select-upload-agent',
  agentCard: 'agent-card',
};

export const PANEL_TEXT = {
  crumb: 'Admin console',
  erpSectionHeading: 'ERP data collections',
  erpSectionText:
    'Browse records by type across all companies. Open a company from Companies to see only its records. New records are saved to MongoDB.',
  recordsAcrossCompanies: 'Records across all companies.',
  fxSubtitle: 'Global exchange-rate reference data.',
  searchPlaceholder: 'Search any column',
  noRecords: /no records (match|found)/i,
  recordSaved: /record saved/i,
  recordDeleted: /deleted \d+ records?/i,
  auditSearchPlaceholder: 'Search actor or detail',
  noEvents: /no events/i,
  permissionsUpdated: /permissions updated/i,
  restored: /sample database restored/i,
  sqlExported: /exported as sql|copied to your clipboard/i,
  auditExported: /audit log exported|copied to your clipboard/i,
  userPermissions: 'User permissions',
  userPermissionsText: 'Limits for the User role. Admins always keep full access.',
  erpDataSettingsText: 'ERP records are stored in MongoDB. Chat queries use a fresh server snapshot across 11 collections.',
  restoreWarning: /returns to the original sample data|will be lost|replaced/i,
  uploadsOff: /turned off document uploads/i,
  liveOff: /turned off by your admin|disabled by (your )?admin|not available/i,
  sessionExpired: /session has expired|sign in again/i,
  accessDenied: /don.t have access/i,
  loadingDatabase: /loading the company database/i,
  /** Values a page must never show as text. */
  brokenValue: /\bNaN\b|\bundefined\b|\bnull\b/,
  /** Stack traces, file paths and DB internals that must never be returned to the client. */
  technicalLeak:
    /\bat \S+ \(\S+:\d+:\d+\)|node_modules|\/srv\/|\/app\/|[A-Z]:\\|server\.js|MongoError|MongoServerError|E11000|\bmongodb(\+srv)?:\/\/|stack"\s*:|process\.env|DATABASE_URL|MONGO_URI/i,
  /** Secrets that must never be in an export, an audit detail or an API answer. */
  secret: /password|passwd|\$2[aby]\$\d\d\$|bearer\s+[a-z0-9._-]{20,}|sk-ant-|api[_-]?key|"token"\s*:/i,
};

/** The 11 ERP collections: SQL table, card title, card subtitle, sample-data count. */
export const COLLECTIONS = [
  { table: 'companies', label: 'Companies', note: 'Client companies · currency → Exchange Rates', baseline: 30 },
  { table: 'erp_modules', label: 'ERP Modules', note: 'Linked to Companies', baseline: 180 },
  { table: 'chart_of_accounts', label: 'Chart of Accounts', note: 'Linked to Companies', baseline: 480 },
  { table: 'partners', label: 'Business Partners', note: 'Customers and vendors · linked to Companies', baseline: 420 },
  { table: 'items', label: 'Items', note: 'Linked to Companies', baseline: 180 },
  { table: 'documents', label: 'Invoices & Bills', note: 'Invoices (AR) and bills (AP) · linked to Business Partners', baseline: 1050 },
  { table: 'payments', label: 'Payments', note: 'Linked to Invoices & Bills', baseline: 651 },
  { table: 'journal_entries', label: 'Journal Entries', note: 'Linked to Chart of Accounts', baseline: 600 },
  { table: 'financial_statements', label: 'Financial Statements', note: 'Linked to Companies and Exchange Rates', baseline: 90 },
  { table: 'budgets', label: 'Budgets', note: 'Linked to Companies', baseline: 300 },
  { table: 'fx_rates', label: 'Exchange Rates', note: 'Global reference data', baseline: 7 },
] as const;
export type Collection = (typeof COLLECTIONS)[number];
export type TableName = Collection['table'];
export const BASELINE_TOTAL = 3988;

export const collection = (table: TableName): Collection => COLLECTIONS.find((c) => c.table === table)!;

/** Rows per page in an ERP collection (js/app.js: LIMIT 25). */
export const PAGE_SIZE = 25;
export const pagesFor = (count: number) => Math.max(1, Math.ceil(count / PAGE_SIZE));

/** "1 record", "0 records", "30 records" / "1 event", "500 events". */
export const recordsLabel = (n: number) => `${n} ${n === 1 ? 'record' : 'records'}`;
export const eventsLabel = (n: number) => `${n} ${n === 1 ? 'event' : 'events'}`;

/** Sample companies the sheet names (C001-C007). */
export const SAMPLE_COMPANIES = {
  acme: { company_id: 'C001', name: 'Acme Manufacturing', industry: 'Manufacturing', country: 'United States', city: 'Austin', currency: 'USD', fiscal_year_start: '07-01', erp_system: 'NetSuite', legacy_system: 'Zoho Books' },
  initech: { company_id: 'C003', name: 'Initech Services', currency: 'INR' },
  zenith: { company_id: 'C004', name: 'Zenith Pharma', city: 'Austin' },
  bluewave: { company_id: 'C005', name: 'Bluewave Logistics', legacy: 'Odoo' },
} as const;

/** The sheet's valid company for Add record (Test Data tab). company_id / name get a unique suffix in the tests. */
export const VALID_COMPANY = {
  name: 'QA Test Industries',
  industry: 'Manufacturing',
  country: 'India',
  city: 'Hyderabad',
  currency: 'INR',
  fiscal_year_start: '04-01',
  erp_system: 'NetSuite',
  legacy_system: 'Zoho Books',
};

/** Security / tricky inputs (Test Data tab). */
export const PAYLOADS = {
  script: '<script>alert(1)</script>',
  img: '<img src=x onerror=alert(1)>',
  nosqlBody: { $gt: '' },
  nosqlQuery: ['q[$ne]=x', 'q[$regex]=.*'],
  quote: "O'Brien Ltd",
  sqlInjection: "'); DROP TABLE companies; --",
  backslash: 'back\\slash',
  csvFormula: '=HYPERLINK("http://example.com","click")',
  formulaStarts: ['=1+1', '+cmd', '-2+3', '@SUM(1,1)'],
  regexChars: ['.*', '(', '[', '\\', '+', '?', '%', '$'],
  unicode: ['Café Müller GmbH', 'సుందరం టెక్స్‌టైల్స్'],
  longText: 'a'.repeat(1000),
  orInjection: "' OR '1'='1",
  nosqlText: '{"$ne": null}',
};

export const POLICY_KEYS = ['allowLive', 'allowUploads', 'allowAgentCreate'] as const;
export type PolicyKey = (typeof POLICY_KEYS)[number];
export type Policy = Record<PolicyKey, boolean>;
export const POLICY_LABELS: Record<PolicyKey, { title: string; description: string }> = {
  allowLive: { title: 'Allow Nova Live AI', description: 'Users can switch to AI answers that use their Claude account.' },
  allowUploads: { title: 'Allow document uploads', description: 'Users can upload files and add text to knowledge bases.' },
  allowAgentCreate: { title: 'Allow agent creation', description: 'Users can create their own agents.' },
};

export const PANEL_TIMEOUTS = {
  /** Render (free tier) may need to wake up; the snapshot load follows every sign-in. */
  ready: 90_000,
  /** Saving to the server (MongoDB) - slow when Render is busy. */
  server: 60_000,
  /** Time for the page / toast to update after an action. */
  ui: 15_000,
  /** A local (Nova Local) chat answer. */
  reply: 60_000,
  /** TC-ERP-122/123, TC-AUD-073, TC-SET-048 budgets (server warm). */
  cardsBudget: Number(process.env.ERP_CARDS_BUDGET_MS ?? 3_000),
  collectionBudget: Number(process.env.ERP_COLLECTION_BUDGET_MS ?? 3_000),
  pageChangeBudget: Number(process.env.ERP_PAGE_BUDGET_MS ?? 1_000),
  searchBudget: Number(process.env.ERP_SEARCH_BUDGET_MS ?? 2_000),
  auditLoadBudget: Number(process.env.AUDIT_LOAD_BUDGET_MS ?? 2_000),
  auditFilterBudget: Number(process.env.AUDIT_FILTER_BUDGET_MS ?? 500),
  sqlExportBudget: Number(process.env.SQL_EXPORT_BUDGET_MS ?? 10_000),
};

/** Widths the panels are checked at (TC-COM-013). */
export const VIEWPORT_WIDTHS = [1366, 1024, 768, 375];

/**
 * "Restore sample ERP data" resets MongoDB for EVERY user of the environment. The tests that restore
 * (ERP baseline counts, Settings > Restore ...) run unless SKIP_ERP_RESTORE=1 is set in .env.
 */
export const SKIP_ERP_RESTORE = process.env.SKIP_ERP_RESTORE === '1';

/**
 * Optional second admin (TC-ERP-114, TC-SET-011/063, TC-ERP-124). When not set, the tests create a
 * throwaway admin (pw.auto.*) and delete it afterwards.
 */
export const SECOND_ADMIN =
  process.env.SECOND_ADMIN_USERNAME && process.env.SECOND_ADMIN_PASSWORD
    ? { email: process.env.SECOND_ADMIN_USERNAME, password: process.env.SECOND_ADMIN_PASSWORD }
    : undefined;

/** Non-admin actor the sheet searches the Audit log for (TC-AUD-028/029/040). */
export const KNOWN_ACTOR = process.env.AUDIT_KNOWN_ACTOR ?? 'ramansankar52@gmail.com';
