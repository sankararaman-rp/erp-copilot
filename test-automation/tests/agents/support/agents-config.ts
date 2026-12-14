/**
 * Agents (Admin console > Agents, agent detail page, workspace Agents list) - selectors,
 * paths, texts, seed data and limits. Taken from the live app
 * (https://erp-consultant-copilot.onrender.com/, js/app.js).
 *
 * How agents work in this app (matters for what the tests can check):
 *   - Agents, documents, chats, pins and schedules are kept in the BROWSER (localStorage key
 *     "erp-copilot-v2"), not on the server. There is no /api/agents endpoint.
 *     Each new browser context therefore starts with the seed workspace below, and a test can
 *     change or delete agents freely without touching other tests or other users.
 *   - Only two things reach the server: deleting an agent is reported as an audit event
 *     (POST /api/auth/event, action "agent_deleted"), and the Owner column is looked up in the
 *     users list from GET /api/users (an unknown owner shows "Deleted user").
 *   - Routes: #admin-agents (admin table), #agents (workspace list), #create-agent (builder),
 *     #agent-<id>[-knowledge|-config|-analytics] (detail tabs), #chat-<id>, #new.
 *   - Uploads accept .txt, .csv, .md and .json only, up to 1 MB each, 25 per agent.
 *   - Agent name: required, 3-60 characters, unique (case-insensitive); input maxlength 80.
 *     Client: required, at least 2 characters. Instructions: required, 20-1000 characters.
 *     Starters: up to 4, each 8-120 characters, no duplicates; input maxlength 140.
 *
 * Where the test-case sheet expects behaviour that needs a server round-trip which this app
 * does not make (e.g. "delete fails when offline"), the test checks every part that applies
 * and records the rest as an observation in the report (see observe()).
 */

/** Test categories (one folder each under tests/agents/), in the order of the test-case sheet. */
export const CATEGORIES = [
  'admin-agents-panel',
  'agent-header-tabs',
  'agent-overview',
  'instructions-compliance',
  'agent-knowledge',
  'agent-configuration',
  'agent-analytics',
  'workspace-agents-list',
  'security-access',
  'non-functional',
] as const;
export type Category = (typeof CATEGORIES)[number];

/** Category of a spec file, from its folder. */
export function categoryOf(specFile: string): Category {
  const path = specFile.replace(/\\/g, '/');
  return CATEGORIES.find((c) => path.includes(`/agents/${c}/`)) ?? 'admin-agents-panel';
}

/** Where a category's screenshots go, and their file-name prefix. */
export function resultsFor(category: Category): { folder: string; prefix: string } {
  return { folder: `test-results/agents/${category}`, prefix: `test-case-agents-${category}` };
}

export const AGENTS_PATHS = {
  adminAgents: '/#admin-agents',
  adminDashboard: '/#admin',
  adminAudit: '/#admin-audit',
  agents: '/#agents',
  createAgent: '/#create-agent',
  knowledge: '/#knowledge',
  chat: '/#new',
  login: '/#login',
  agent: (id: string, tab?: 'knowledge' | 'config' | 'analytics') => `/#agent-${id}${tab ? `-${tab}` : ''}`,
  chatById: (id: string) => `/#chat-${id}`,
};

export const STORAGE = {
  /** Signed-in session: { userId, email, token, remember, provider, at }. */
  session: 'erp-copilot-session',
  /** Workspace state: settings, agents, docs, chats, ... */
  workspace: 'erp-copilot-v2',
};

export const AGENTS_IDS = {
  // Admin console frame
  adminLayout: 'admin-layout',
  adminNav: 'admin-nav',
  adminNavDashboard: 'admin-nav-dashboard',
  adminNavAgents: 'admin-nav-agents',
  pageTitle: 'page-title',
  adminLogout: 'admin-logout',
  openChat: 'admin-open-chat',
  theme: 'btn-theme',
  toasts: 'toast-container',
  toastMessage: 'toast-message',
  accessDenied: 'page-access-denied',
  notFound: 'page-not-found',
  auditTable: 'adm-audit-table',

  // Admin console > Agents table
  adminTable: 'adm-agent-table',
  adminEmpty: 'adm-agents-empty',
  adminCreated: 'adm-agent-created',
  adminRow: 'adm-agent-row',
  adminOwner: 'adm-agent-owner',
  adminOpen: 'adm-btn-open-agent',
  adminDelete: 'adm-btn-delete-agent',

  // Dialogs
  confirmModal: 'modal-confirm',
  modalMessage: 'modal-message',
  confirm: 'btn-confirm',
  cancel: 'btn-cancel',
  modalClose: 'btn-modal-close',
  docModal: 'modal-doc',
  docMeta: 'doc-meta',
  feedbackModal: 'modal-feedback',
  feedbackReason1: 'feedback-reason-1',
  submitFeedback: 'btn-submit-feedback',

  // Workspace sidebar
  navBack: 'btn-nav-back',
  navForward: 'btn-nav-forward',
  navNew: 'nav-new',
  navAgents: 'nav-agents',
  navAgentCount: 'nav-agent-count',
  navAdminConsole: 'nav-admin-console',
  pinnedList: 'pinned-list',
  pinnedAgent: 'pinned-agent',
  pinnedEmpty: 'pinned-empty',
  chatItem: 'chat-item',
  chatItemTitle: 'chat-item-title',
  chatMenu: 'btn-chat-menu',
  menuDeleteChat: 'menu-delete-chat',
  palette: 'command-palette',

  // Workspace > Agents list
  agentsPage: 'page-agents',
  newAgent: 'btn-new-agent',
  searchAgents: 'input-search-agents',
  sourceFilter: 'select-source-filter',
  sortAgents: 'select-sort-agents',
  agentCount: 'agent-count',
  agentList: 'agent-list',
  cardNewAgent: 'card-new-agent',
  emptyAgents: 'empty-agents',
  clearFilters: 'btn-clear-filters',
  card: 'agent-card',
  cardName: 'agent-name',
  cardClient: 'agent-client',
  cardDescription: 'agent-description',
  cardMigration: 'agent-migration',
  cardDocs: 'agent-doc-count',
  cardChats: 'agent-chat-count',
  cardPin: 'btn-pin-agent',
  cardChat: 'btn-chat-agent',
  cardManage: 'btn-manage-agent',
  cardDuplicate: 'btn-duplicate-agent',
  cardDelete: 'btn-delete-agent',

  // Builder (#create-agent)
  builderPage: 'page-builder',
  builderForm: 'builder-form',
  builderNext: 'btn-builder-next',
  builderCreate: 'btn-builder-create',
  builderCancel: 'btn-builder-cancel',

  // Agent detail (#agent-<id>)
  agentPage: 'page-agent',
  backToAgents: 'link-back-agents',
  agentTitle: 'agent-title',
  agentSubtitle: 'agent-subtitle',
  pinDetail: 'btn-pin-agent-detail',
  startChat: 'btn-start-chat',
  tabOverview: 'tab-overview',
  tabKnowledge: 'tab-knowledge',
  tabConfig: 'tab-config',
  tabAnalytics: 'tab-analytics',
  kbCount: 'kb-count',

  // Overview
  stats: 'agent-stats',
  statDocs: 'stat-docs',
  statPassages: 'stat-passages',
  statChats: 'stat-chats',
  statQuestions: 'stat-questions',
  statHelpful: 'stat-helpful',
  instructions: 'agent-instructions',
  starters: 'agent-starters',
  starterChip: 'agent-starter-chip',
  recentChats: 'agent-recent-chats',

  // Knowledge
  dropzone: 'dropzone',
  fileInput: 'input-file',
  docTitle: 'input-doc-title',
  docContent: 'input-doc-content',
  addDoc: 'btn-add-doc',
  docCount: 'doc-count',
  docFilter: 'input-doc-filter',
  docTable: 'doc-table',
  docRow: 'doc-row',
  docName: 'doc-name',
  docType: 'doc-type',
  docSize: 'doc-size',
  docChunks: 'doc-chunks',
  viewDoc: 'btn-view-doc',
  deleteDoc: 'btn-delete-doc',
  emptyDocs: 'empty-docs',

  // Configuration
  configForm: 'config-form',
  nameInput: 'input-agent-name',
  clientInput: 'input-client-name',
  sourceSelect: 'select-source',
  targetSelect: 'select-target',
  descriptionInput: 'input-description',
  instructionsInput: 'input-instructions',
  toneConcise: 'radio-tone-concise',
  toneDetailed: 'radio-tone-detailed',
  starterInput: (n: number) => `input-starter-${n}`,
  starterError: (n: number) => `error-starter-${n}`,
  nameError: 'error-agent-name',
  clientError: 'error-client-name',
  instructionsError: 'error-instructions',
  saveConfig: 'btn-save-config',
  discardConfig: 'btn-discard-config',
  deleteAgentConfig: 'btn-delete-agent-config',

  // Analytics
  anTotal: 'an-total',
  anAnswered: 'an-answered',
  anGaps: 'an-gaps',
  anUpDown: 'an-up',
  anChart: 'an-chart',
  anBar: 'an-bar',
  anTopDocs: 'an-top-docs',
  anGapList: 'an-gap-list',

  // Chat
  composer: 'input-message',
  send: 'btn-send',
  stop: 'btn-stop',
  selectedAgent: 'selected-agent',
  userMessage: 'message-user',
  assistantMessage: 'message-assistant',
  thumbsUp: 'btn-thumbs-up',
  thumbsDown: 'btn-thumbs-down',

  // Login
  loginEmail: 'input-email',
};

export const AGENTS_TEXT = {
  heading: 'Agents',
  crumb: 'Admin console',
  agentDeleted: /agent deleted/i,
  agentDuplicated: /agent duplicated/i,
  changesSaved: /changes saved/i,
  changesDiscarded: /changes discarded/i,
  deleteWarning: /can.t be undone|cannot be undone|permanent/i,
  agentNotFound: /agent not found/i,
  noLongerExists: /no longer exists|not found|was deleted|unavailable/i,
  noChats: /no chats yet/i,
  noStarters: /no starters/i,
  noDocuments: /no documents yet/i,
  noAgentsAdmin: /no agents/i,
  noAgentsMatch: /no agents (match|found)/i,
  required: /required/i,
  duplicateName: /already exists/i,
  unsupportedFile: /isn.t supported|not supported|\.txt, \.csv, \.md or \.json/i,
  tooLarge: /larger than|too large|1 MB|size limit/i,
  emptyFile: /is empty|empty file/i,
  duplicateFile: /already exists/i,
  uploaded: /uploaded \d+ documents?/i,
  /** Agent answers when its documents don't cover a question. */
  noAnswer:
    /couldn.t find|could not find|not (in|covered)|no (match|matching|relevant|information|documents?)|(don|doesn).t have|isn.t in|nothing (in|about)|upload/i,
  /** Values a page must never show as text. */
  brokenValue: /\bNaN\b|\bundefined\b|\bnull\b/,
  offline: /offline|network|connect|failed to fetch|couldn.t|try again|unavailable/i,
  loadingDatabase: /loading the company database/i,
};

/** The seed workspace every new browser starts with (js/app.js seedAgents / seedDocs / seedChats). */
export const SEED_AGENTS = {
  acme: {
    id: 'acme',
    name: 'Acme Manufacturing Copilot',
    client: 'Acme Manufacturing',
    source: 'Zoho Books',
    target: 'NetSuite',
    initials: 'AM',
    docs: 5,
    pinned: true,
    starters: [
      'How does this client handle intercompany transfers?',
      'What’s the mapping for Zoho tax codes to NetSuite?',
      'Who approves vendor bills above 50,000 USD?',
      'Which NetSuite account is used for petty cash?',
    ],
  },
  globex: {
    id: 'globex',
    name: 'Globex Retail Copilot',
    client: 'Globex Retail',
    source: 'QuickBooks Online',
    target: 'NetSuite',
    initials: 'GR',
    docs: 1,
    pinned: false,
    starters: ['How is Customer Type mapped?', 'What happens to the Display Name field?', 'How are billing addresses migrated?'],
  },
  initech: {
    id: 'initech',
    name: 'Initech Services Copilot',
    client: 'Initech Services',
    source: 'Tally ERP',
    target: 'NetSuite',
    initials: 'IS',
    docs: 0,
    pinned: false,
    starters: ['What does the chart of accounts look like?', 'Summarize the approval process'],
  },
} as const;
export type SeedAgentKey = keyof typeof SEED_AGENTS;
export const SEED_AGENT_LIST = [SEED_AGENTS.acme, SEED_AGENTS.globex, SEED_AGENTS.initech];

/** App limits (js/app.js). */
export const LIMITS = {
  maxFileBytes: 1024 * 1024,
  maxDocsPerAgent: 25,
  nameMax: 60,
  nameInputMax: 80,
  instructionsMax: 1000,
  startersMax: 4,
  starterMax: 120,
  allowedTypes: ['txt', 'csv', 'md', 'json'],
};

export const AGENTS_TIMEOUTS = {
  /** Render (free tier) may need to wake up; the snapshot load follows every sign-in. */
  ready: 90_000,
  /** Time for the page / toast to update after an action. */
  ui: 15_000,
  /** A local (Nova Local) answer; a live answer can take longer. */
  reply: 60_000,
  /** NFR-01 / AP-15: page usable within this time (server warm). */
  loadBudget: Number(process.env.AGENTS_LOAD_BUDGET_MS ?? 3_000),
};

/** AD-22: widths the layout is checked at (the last one is a phone). */
export const VIEWPORT_WIDTHS = [1920, 1366, 1024, 768, 390];
