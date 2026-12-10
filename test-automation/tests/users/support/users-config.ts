/**
 * Admin console > Users (#admin-users) - selectors, paths, texts, seed data and limits.
 * Taken from the live app (https://erp-consultant-copilot.onrender.com/, js/app.js).
 *
 * How the Users page works (matters for what the tests can check):
 *   - The list comes from GET /api/users (admin only). Search, Role and Status filters run in
 *     the browser on that list: typing or choosing a filter makes NO request.
 *   - Search matches name or email only (trimmed, case-insensitive, plain "includes").
 *   - Add user  -> POST   /api/users                     (name, email, role, provider, password)
 *     Edit      -> PATCH  /api/users/:id                 (only the changed fields: name, email, role).
 *                  Saving with no changes sends NO request: the modal closes with "No changes to save".
 *     Suspend / Activate -> PATCH /api/users/:id          (status) - no confirmation dialog
 *     Reset password     -> POST  /api/users/:id/reset-password (confirm dialog; temporary password in a toast)
 *     Delete             -> DELETE /api/users/:id         (confirm dialog)
 *   - "Chats": each user's browser reports its chat count (PUT /api/auth/me/chat-count, ~1 s after a
 *     change); the list shows that server count (for the signed-in admin, this browser's own count).
 *   - If the list can't be loaded, an error banner with a Retry button (adm-users-retry) is shown.
 *   - Suspend and Delete are disabled on the signed-in admin's own row.
 */

/**
 * Test categories (one folder each under tests/users/), in the order of the test-case sheet.
 */
export const CATEGORIES = [
  'access-navigation',
  'user-list',
  'search',
  'filters',
  'add-user',
  'edit-user',
  'suspend-activate',
  'reset-password',
  'delete-user',
  'admin-safeguards',
  'audit-integration',
  'security-api',
  'ui-accessibility',
  'performance',
] as const;
export type Category = (typeof CATEGORIES)[number];

/** Category of a spec file, from its folder. */
export function categoryOf(specFile: string): Category {
  const path = specFile.replace(/\\/g, '/');
  return CATEGORIES.find((c) => path.includes(`/users/${c}/`)) ?? 'user-list';
}

/** Where a category's screenshots go, and their file-name prefix. */
export function resultsFor(category: Category): { folder: string; prefix: string } {
  return { folder: `test-results/users/${category}`, prefix: `test-case-users-${category}` };
}

export const USERS_PATHS = {
  users: '/#admin-users',
  dashboard: '/#admin',
  agents: '/#admin-agents',
  erpData: '/#admin-database',
  audit: '/#admin-audit',
  chat: '/#new',
  login: '/#login',
};

export const USERS_IDS = {
  // Admin console frame
  layout: 'admin-layout',
  nav: 'admin-nav',
  navDashboard: 'admin-nav-dashboard',
  navUsers: 'admin-nav-users',
  navAgents: 'admin-nav-agents',
  pageTitle: 'page-title',
  adminName: 'admin-name',
  roleBadge: 'user-role',
  logout: 'admin-logout',
  openChat: 'admin-open-chat',
  theme: 'btn-theme',
  toasts: 'toast-container',
  accessDenied: 'page-access-denied',
  loadError: 'adm-dashboard-error',
  retryLoad: 'adm-dashboard-retry',
  dashboardStats: 'admin-stats',
  agentTable: 'adm-agent-table',
  auditTable: 'adm-audit-table',

  // Users page toolbar
  search: 'adm-input-user-search',
  roleFilter: 'adm-select-role-filter',
  statusFilter: 'adm-select-status-filter',
  count: 'adm-user-count',
  addUser: 'adm-btn-add-user',

  // Users table
  table: 'adm-user-table',
  row: 'adm-user-row',
  rowName: 'adm-user-name',
  rowEmail: 'adm-user-email',
  rowRole: 'adm-user-role',
  rowProvider: 'adm-user-provider',
  rowStatus: 'adm-user-status',
  rowChats: 'adm-user-chats',
  edit: 'adm-btn-edit-user',
  toggleStatus: 'adm-btn-toggle-status',
  resetPassword: 'adm-btn-reset-password',
  delete: 'adm-btn-delete-user',
  empty: 'adm-users-empty',
  usersLoadError: 'adm-users-error',
  usersRetry: 'adm-users-retry',

  // Add / Edit user modal (data-testid="modal-x-user")
  userModal: 'modal-x-user',
  modalTitle: 'modal-title',
  modalClose: 'btn-modal-close',
  cancel: 'btn-cancel',
  nameInput: 'adm-input-user-name',
  emailInput: 'adm-input-user-email',
  roleSelect: 'adm-select-user-role',
  passwordInput: 'adm-input-user-password',
  save: 'adm-btn-save-user',
  nameError: 'adm-error-user-name',
  emailError: 'adm-error-user-email',
  roleError: 'adm-error-user-role',
  passwordError: 'adm-error-user-password',

  // Confirm dialog (Reset password / Delete)
  confirmModal: 'modal-confirm',
  modalMessage: 'modal-message',
  confirm: 'btn-confirm',

  // Chat workspace (normal user)
  composer: 'input-message',
  send: 'btn-send',
  stop: 'btn-stop',
  assistantMessage: 'message-assistant',
  userMenu: 'btn-user-menu',
};

export const USERS_TEXT = {
  heading: 'Users',
  crumb: 'Admin console',
  searchPlaceholder: 'Search name or email',
  passwordHint: 'At least 10 characters with a letter and a number.',
  signInNote: 'Email and password. Users can also link Google or Apple.',
  empty: /no users (match|found)/i,
  loadingDatabase: /loading the company database/i,
  added: /user added/i,
  updated: /user updated/i,
  deleted: /deleted/i,
  suspendedToast: /suspended/i,
  activatedToast: /activated/i,
  tempPassword: /Temporary password for/i,
  duplicate: /already exists|already (in use|registered|taken)/i,
  required: /required/i,
  /** Empty or bad full name: "Name is required" or "Name must be 2 to 60 characters". */
  nameInvalid: /required|must be|characters|at least/i,
  noChanges: /no changes/i,
  invalidEmail: /valid email/i,
  passwordPolicy: /10|letter|number|bytes|characters/i,
  nameLength: /characters|too long|at most|maximum|at least/i,
  sessionExpired: /session has expired|sign in again/i,
  accountSuspended: /suspended|inactive|disabled|deactivated|contact (your |the )?admin/i,
  wrongPassword: /incorrect|invalid|wrong/i,
  notFound: /not found|no longer exists|doesn.t exist|does not exist|was deleted/i,
  selfProtection: /can.t (suspend|delete|remove) (yourself|your own)/i,
  lastAdmin: /last (active )?admin/i,
  offline: /offline|network|connect|failed to fetch|couldn.t|try again|unavailable/i,
  /** Last sign-in cell: "Just now", "3 min ago", "15 h ago", "5 d ago", a short date, or "Never". */
  lastSignIn: /^(Just now|\d+ min ago|\d+ h ago|\d+ d ago|[A-Z][a-z]{2,3} \d{1,2}|\d{1,2} [A-Z][a-z]{2,3}|Never)$/,
  /** Stack traces, file paths and DB internals that must never be returned to the client. */
  technicalLeak: /\bat \S+ \(\S+:\d+:\d+\)|node_modules|\/srv\/|\/app\/|[A-Z]:\\|server\.js|MongoError|MongoServerError|E11000|\bmongodb(\+srv)?:\/\/|stack"\s*:/i,
};

/**
 * Seed users the test cases name. Only their NAMES are kept here: emails, roles and
 * statuses are read from GET /api/users, which is the source of truth for every expected list.
 * The tests NEVER change these accounts; every change is made on throwaway users.
 */
export const SEED = {
  erpAdmin: process.env.ADMIN_DISPLAY_NAME ?? 'ERP Admin',
  aishaAdmin: 'Aisha Admin',
  demoConsultant: 'Demo Consultant',
  samSuspended: 'Sam Suspended',
  rahulIyer: 'Rahul Iyer',
  priyaSharma: 'Priya Sharma',
  rpSankararaman: 'R P SANKARARAMAN',
};

export const USERS_TIMEOUTS = {
  /** Render (free tier) may need to wake up; the snapshot load follows every sign-in. */
  ready: 90_000,
  /** Saving a user is slow on the server (~4 s, more when Render is busy). */
  server: 60_000,
  /** Time for the list / toast to update after the server answered. */
  ui: 30_000,
  /** TC-USR-023 / 167: list usable within this time (server warm). */
  loadBudget: Number(process.env.USERS_LOAD_BUDGET_MS ?? 3_000),
};

/**
 * TC-USR-143 (API part) sends suspend / demote / delete for the ONLY active admin, i.e. the
 * .env admin. If the server wrongly accepts one of them, every other suite loses its admin, so
 * this part only runs when RUN_DESTRUCTIVE_ADMIN_TESTS=1 is set in .env.
 */
export const RUN_DESTRUCTIVE_ADMIN_TESTS = process.env.RUN_DESTRUCTIVE_ADMIN_TESTS === '1';
