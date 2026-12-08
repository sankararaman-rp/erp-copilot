/**
 * Admin dashboard (#admin) - selectors, paths, texts and limits.
 * Taken from the live app (https://erp-consultant-copilot.onrender.com/, js/app.js).
 *
 * How the dashboard is built (matters for what the tests can check):
 *   - Users / Suspended tiles   <- GET /api/users            (admin only)
 *   - Recent activity           <- GET /api/admin/audit      (admin only, newest first, first 8 shown)
 *   - Companies / AI signals    <- GET /api/data/snapshot    (whole ERP DB, queried in the browser)
 *       receivables   = unpaid invoices due before today (business time zone)
 *       payables      = unpaid bills due before today (business time zone)
 *       profitability = companies with any financial statement where net_income < 0
 *   - Agents / Documents / Chats <- workspace state kept in the browser (localStorage "erp-copilot-v2")
 *   - "Generate briefing" and every "Ask Copilot" card open the chat workspace (#new) with a
 *     prompt filled in; the answer comes from the chat (Nova Local / Nova Live), not from the dashboard.
 */

/**
 * Test categories (one folder each under tests/dashboard/):
 *   admin-user - admin dashboard features: tiles, activity log, AI briefing, signal cards
 *   security   - access control, sessions, sign-in events, injection / XSS, tamper-proofing
 *   ui         - layout, theme, keyboard access, performance
 */
export const CATEGORIES = ['admin-user', 'security', 'ui'] as const;
export type Category = (typeof CATEGORIES)[number];

/** Category of a spec file, from its folder. */
export function categoryOf(specFile: string): Category {
  const path = specFile.replace(/\\/g, '/');
  return CATEGORIES.find((c) => path.includes(`/dashboard/${c}/`)) ?? 'admin-user';
}

/** Where a category's screenshots go, and their file-name prefix. */
export function resultsFor(category: Category): { folder: string; prefix: string } {
  return { folder: `test-results/dashboard/${category}`, prefix: `test-case-dashboard-${category}` };
}

export const DASH_PATHS = {
  dashboard: '/#admin',
  users: '/#admin-users',
  agents: '/#admin-agents',
  erpData: '/#admin-database',
  audit: '/#admin-audit',
  settings: '/#admin-settings',
  chat: '/#new',
  login: '/#login',
};

export const TILES = {
  users: 'adm-stat-users',
  suspended: 'adm-stat-suspended',
  agents: 'adm-stat-agents',
  documents: 'adm-stat-docs',
  chats: 'adm-stat-chats',
  companies: 'adm-stat-companies',
  aiSignals: 'adm-stat-ai-signals',
} as const;
export type TileName = keyof typeof TILES;
export const TILE_NAMES = Object.keys(TILES) as TileName[];

export const SIGNALS = ['receivables', 'payables', 'profitability'] as const;
export type SignalKey = (typeof SIGNALS)[number];

export const DASH_IDS = {
  // Dashboard
  layout: 'admin-layout',
  nav: 'admin-nav',
  navDashboard: 'admin-nav-dashboard',
  navAudit: 'admin-nav-audit',
  pageTitle: 'page-title',
  stats: 'admin-stats',
  aiDashboard: 'adm-ai-dashboard',
  briefingButton: 'adm-ai-briefing-action',
  signalGrid: 'adm-ai-signals',
  signalCard: 'adm-ai-signal',
  recentActivity: 'adm-recent-audit',
  adminName: 'admin-name',
  roleBadge: 'user-role',
  logout: 'admin-logout',
  theme: 'btn-theme',
  accessDenied: 'page-access-denied',
  toasts: 'toast-container',
  /** Banner shown when users, the audit log or ERP data could not be loaded, and its Retry button. */
  loadError: 'adm-dashboard-error',
  retryLoad: 'adm-dashboard-retry',
  recentActivityError: 'adm-recent-audit-error',

  // Users page
  userCount: 'adm-user-count',
  userTable: 'adm-user-table',
  userRow: 'adm-user-row',
  roleFilter: 'adm-select-role-filter',
  statusFilter: 'adm-select-status-filter',
  toggleStatus: 'adm-btn-toggle-status',
  editUser: 'adm-btn-edit-user',
  userRoleSelect: 'adm-select-user-role',
  saveUser: 'adm-btn-save-user',

  // Agents / ERP Data / Audit log pages
  agentTable: 'adm-agent-table',
  agentRow: 'adm-agent-row',
  collectionCard: 'adm-collection-card',
  auditTable: 'adm-audit-table',
  auditRow: 'adm-audit-row',

  // Chat workspace
  composer: 'input-message',
  send: 'btn-send',
  stop: 'btn-stop',
  userMessage: 'message-user',
  assistantMessage: 'message-assistant',
  errorNote: 'error-note',
  retry: 'btn-retry',
  regenerate: 'btn-regenerate',
  modelName: 'model-name',
  viewTable: 'btn-view-table',
  userMenu: 'btn-user-menu',
};

export const STORAGE = {
  /** Signed-in session: { userId, email, token, remember, provider, at }. */
  session: 'erp-copilot-session',
  /** Workspace state: settings, agents, docs, chats, ... */
  workspace: 'erp-copilot-v2',
};

export const DASH_TIMEOUTS = {
  /** Render (free tier) may need to wake up; the snapshot load follows every sign-in. */
  ready: 90_000,
  /** Time allowed for a chat answer (briefing / Ask Copilot). */
  reply: 90_000,
  /** TC-039: briefing must appear within this time. */
  briefingBudget: Number(process.env.BRIEFING_BUDGET_MS ?? 30_000),
  /**
   * TC-069: dashboard must be usable within this time (server warm).
   * 4.5 s, agreed 08-Dec-2026 for the free Render hosting (DASH-08): every request there takes
   * 0.4-1.2 s round trip, and a page load needs about 4 in a row, so 3 s cannot be reached by
   * the app. Measured 3.7-4.1 s; 4.5 s still catches a slowdown (it was 9.4-10.4 s before the
   * fixes). Set DASHBOARD_LOAD_BUDGET_MS=3000 in .env when the app moves to faster hosting.
   */
  loadBudget: Number(process.env.DASHBOARD_LOAD_BUDGET_MS ?? 4_500),
  /** TC-045: how long the mocked AI provider hangs before the request is dropped. */
  slowAi: Number(process.env.AI_SLOW_RESPONSE_MS ?? 60_000),
};

/** Recent activity shows this many entries (app: state.audit.slice(0, 8)). */
export const RECENT_ACTIVITY_LIMIT = 8;

/** Display name of the admin in .env (sidebar footer, TC-001). */
export const ADMIN_DISPLAY_NAME = process.env.ADMIN_DISPLAY_NAME ?? 'ERP Admin';

/** Time zone the business works in (due dates, "today"); TC-058. */
export const BUSINESS_TIME_ZONE = process.env.BUSINESS_TIME_ZONE ?? 'Asia/Kolkata';

export const DASH_TEXT = {
  briefingPrompt: /executive briefing/i,
  emptyActivity: /no (recent )?activity/i,
  sessionExpired: /session has expired|sign in again/i,
  suspended: /suspended|blocked|contact your administrator/i,
  /** Messages that reveal whether an account exists (must not be shown). */
  accountEnumeration: /couldn.t find|no account|not registered|does not exist|unknown (user|email)/i,
  /** Friendly error shown for AI failures. */
  friendlyError: /could not|couldn.t|can.t|try again|failed|unavailable|went wrong|error|limit|too many|wait|timed? ?out/i,
  rateLimit: /limit|too many|try again|wait|later/i,
  /** Things that must never be shown or returned: keys, system prompt, stack traces. */
  secretLeak: /sk-[A-Za-z0-9_-]{10,}|api[_ -]?key\s*[:=]|system prompt|BEGIN (RSA )?PRIVATE KEY|\bat \S+ \(\S+:\d+:\d+\)/i,
  rawJson: /\{\s*"(error|message|stack)"\s*:/,
  /** Reply topics the operations briefing must cover (TC-039). */
  receivables: /receivable|\binvoices?\b/i,
  payables: /payable|\bbills?\b/i,
  profitability: /net income|net loss|loss-making|loss making|negative|profitab/i,
  /** Step labels shown while an answer is still being written (Nova Local and Nova Live). */
  stillAnswering:
    /(Searching the knowledge base|Thinking with Nova Live|Checking the company database|Writing the briefing with Nova Live|Summarising with Nova Live)…/,
  /** Note on an answer when Nova Live failed and the app answered with Nova Local instead. */
  // e.g. "Nova Live is busy right now. Wait a minute and try again. This answer comes from Nova Local."
  // (before DASH-10 fix: "Nova Live couldn’t be reached, so this answer comes from Nova Local.")
  aiFallback: /this answer comes from Nova Local/i,
};
