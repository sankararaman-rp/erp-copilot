import { expect, type Locator, type Page } from '@playwright/test';
import { adminSession, type SignedIn } from '../../dashboard/support/admin-api';
import { seedSession } from '../../dashboard/support/admin-dashboard.page';
import { AGENTS_IDS, AGENTS_PATHS, AGENTS_TEXT, AGENTS_TIMEOUTS, STORAGE } from './agents-config';

/** A file to upload, built in memory. */
export interface UploadFile {
  name: string;
  mimeType: string;
  buffer: Buffer;
}

export function textFile(name: string, content: string, mimeType = 'text/plain'): UploadFile {
  return { name, mimeType, buffer: Buffer.from(content, 'utf8') };
}

/** A file of exactly `bytes` bytes (for size-limit tests). */
export function sizedFile(name: string, bytes: number, mimeType = 'application/octet-stream'): UploadFile {
  return { name, mimeType, buffer: Buffer.alloc(bytes, 'a') };
}

/** One row of Admin console > Agents, as shown on screen. */
export interface AdminAgentRow {
  name: string;
  initials: string;
  avatarColor: string;
  client: string;
  owner: string;
  documents: string;
  chats: string;
  created: string;
  actions: string[];
}

/**
 * Everything the admin console and the workspace share: signing in, toasts, the confirm
 * dialog, the sidebar and the theme button.
 */
export class AppShell {
  readonly toasts: Locator;
  readonly confirmModal: Locator;
  readonly confirmMessage: Locator;
  readonly confirmButton: Locator;
  readonly confirmCancel: Locator;
  readonly themeButton: Locator;
  readonly navAgentCount: Locator;
  readonly pinnedAgents: Locator;
  readonly chatItems: Locator;
  readonly notFound: Locator;
  readonly accessDenied: Locator;
  readonly loginEmail: Locator;
  readonly loadingDatabase: Locator;
  session?: SignedIn;

  constructor(readonly page: Page) {
    const id = (testId: string) => page.getByTestId(testId);
    this.toasts = id(AGENTS_IDS.toasts);
    this.confirmModal = id(AGENTS_IDS.confirmModal);
    this.confirmMessage = this.confirmModal.getByTestId(AGENTS_IDS.modalMessage);
    this.confirmButton = this.confirmModal.getByTestId(AGENTS_IDS.confirm);
    this.confirmCancel = this.confirmModal.getByTestId(AGENTS_IDS.cancel);
    this.themeButton = id(AGENTS_IDS.theme).first();
    this.navAgentCount = id(AGENTS_IDS.navAgentCount);
    this.pinnedAgents = id(AGENTS_IDS.pinnedAgent);
    this.chatItems = id(AGENTS_IDS.chatItem);
    this.notFound = id(AGENTS_IDS.notFound);
    this.accessDenied = id(AGENTS_IDS.accessDenied);
    this.loginEmail = id(AGENTS_IDS.loginEmail);
    this.loadingDatabase = page.getByText(AGENTS_TEXT.loadingDatabase).filter({ visible: true });
  }

  toast(text: string | RegExp): Locator {
    return this.toasts.getByText(text);
  }

  /** Signs the admin in through the API (no login form) and opens `path`. */
  async openAsAdmin(path: string = AGENTS_PATHS.adminAgents): Promise<SignedIn> {
    this.session = await adminSession();
    await seedSession(this.page, this.session);
    await this.goto(path);
    return this.session;
  }

  /** Admin display name ("ERP Admin"), as the server knows it. */
  get adminName(): string {
    return this.session?.user.name ?? process.env.ADMIN_DISPLAY_NAME ?? 'ERP Admin';
  }

  /** Signed-in user's id (owner of the chats and agents this browser creates). */
  get userId(): string {
    expect(this.session, 'signed in through openAsAdmin()').toBeTruthy();
    return this.session!.user.id;
  }

  async goto(path: string): Promise<void> {
    await this.page.goto(path);
    await this.waitForApp();
  }

  /** The app has started (signed in, snapshot loaded). */
  async waitForApp(): Promise<void> {
    await expect(this.page.locator('#app, body').first()).not.toBeEmpty({ timeout: AGENTS_TIMEOUTS.ready });
    await expect(this.loadingDatabase).toHaveCount(0, { timeout: AGENTS_TIMEOUTS.ready });
  }

  /** Browser refresh. */
  async reload(): Promise<void> {
    await this.page.reload();
    await this.waitForApp();
  }

  /**
   * Signs in again in this tab after a log out (API sign-in, session written to storage).
   * Use a fresh `adminSession()` result: logging out ends the old token.
   */
  async signInAgain(session: SignedIn, path: string): Promise<void> {
    this.session = session;
    await this.page.evaluate(
      ({ key, value }) => localStorage.setItem(key, value),
      {
        key: STORAGE.session,
        value: JSON.stringify({
          userId: session.user.id,
          email: session.user.email,
          token: session.token,
          remember: true,
          provider: 'Email',
          at: Date.now(),
        }),
      },
    );
    // Reload first so the app reads the new session (it sends a signed-in user from #login to its
    // home page), THEN go to `path`. Going to `path` first would be undone: without a session the
    // app rewrites any address to #login, and the reload would then land on the home page.
    await this.page.reload();
    await this.waitForApp();
    await this.page.goto(path);
    await this.waitForApp();
  }

  /** Names in the sidebar "Pinned" section. */
  async pinnedNames(): Promise<string[]> {
    return (await this.pinnedAgents.allInnerTexts()).map((t) => t.replace(/^[A-Z?]{1,2}\s+/, '').trim());
  }

  /** Current theme: <html data-theme>, else "dark" / "light" from the class list. */
  async theme(): Promise<string> {
    return this.page.evaluate(
      () =>
        document.documentElement.getAttribute('data-theme') ??
        document.body.getAttribute('data-theme') ??
        (document.documentElement.classList.contains('dark') ? 'dark' : 'light'),
    );
  }

  /** Number of tabs/entries in this tab's history. */
  async historyLength(): Promise<number> {
    return this.page.evaluate(() => history.length);
  }
}

/** Admin console > Agents (#admin-agents). */
export class AdminAgentsPage extends AppShell {
  readonly layout: Locator;
  readonly navItem: Locator;
  readonly title: Locator;
  readonly table: Locator;
  /** 'No agents.' shown in place of the table when there are none. */
  readonly empty: Locator;
  readonly rows: Locator;
  readonly logout: Locator;
  readonly openChatWorkspace: Locator;

  constructor(page: Page) {
    super(page);
    this.layout = page.getByTestId(AGENTS_IDS.adminLayout);
    this.navItem = page.getByTestId(AGENTS_IDS.adminNavAgents);
    this.title = this.layout.getByTestId(AGENTS_IDS.pageTitle);
    this.table = page.getByTestId(AGENTS_IDS.adminTable);
    this.empty = page.getByTestId(AGENTS_IDS.adminEmpty);
    this.rows = page.getByTestId(AGENTS_IDS.adminRow);
    this.logout = page.getByTestId(AGENTS_IDS.adminLogout);
    this.openChatWorkspace = page.getByTestId(AGENTS_IDS.openChat);
  }

  async open(): Promise<void> {
    await this.goto(AGENTS_PATHS.adminAgents);
    await this.waitReady();
  }

  async waitReady(): Promise<void> {
    await expect(this.layout, 'admin console is shown').toBeVisible({ timeout: AGENTS_TIMEOUTS.ready });
    // With no agents the app shows only the empty state, not an empty table.
    await expect(this.table.or(this.empty), 'agents table (or empty state) is shown').toBeVisible({ timeout: AGENTS_TIMEOUTS.ready });
  }

  async reload(): Promise<void> {
    await super.reload();
    await this.waitReady();
  }

  /** Row whose Agent cell shows `name`. */
  row(name: string): Locator {
    return this.rows.filter({ has: this.page.locator('td.name', { hasText: name }) });
  }

  nameCell(name: string): Locator {
    return this.row(name).locator('td.name');
  }

  openButton(name: string): Locator {
    return this.row(name).getByTestId(AGENTS_IDS.adminOpen);
  }

  deleteButton(name: string): Locator {
    return this.row(name).getByTestId(AGENTS_IDS.adminDelete);
  }

  /** Header labels of the table, in order. */
  async headers(): Promise<string[]> {
    return (await this.table.locator('thead th').allInnerTexts()).map((h) => h.trim());
  }

  async readRows(): Promise<AdminAgentRow[]> {
    return this.rows.evaluateAll((rows) =>
      rows.map((tr) => {
        const cells = [...tr.children] as HTMLElement[];
        const avatar = tr.querySelector('.avatar') as HTMLElement | null;
        const initials = (avatar?.textContent ?? '').trim();
        const nameText = (cells[0]?.textContent ?? '').trim();
        return {
          name: initials && nameText.startsWith(initials) ? nameText.slice(initials.length).trim() : nameText,
          initials,
          avatarColor: avatar ? getComputedStyle(avatar).getPropertyValue('--c').trim() || getComputedStyle(avatar).backgroundColor : '',
          client: (cells[1]?.innerText ?? '').trim(),
          owner: (cells[2]?.innerText ?? '').trim(),
          documents: (cells[3]?.innerText ?? '').trim(),
          chats: (cells[4]?.innerText ?? '').trim(),
          created: (cells[5]?.innerText ?? '').trim(),
          actions: [...tr.querySelectorAll('a,button')].map((b) => (b.textContent ?? '').trim()),
        };
      }),
    );
  }

  async rowFor(name: string): Promise<AdminAgentRow> {
    const row = (await this.readRows()).find((r) => r.name === name);
    expect(row, `admin table has a row for "${name}"`).toBeTruthy();
    return row!;
  }

  /** Clicks Delete in the agent's row and confirms. */
  async deleteAgent(name: string): Promise<void> {
    await this.deleteButton(name).click();
    await expect(this.confirmModal, 'confirmation dialog').toBeVisible();
    await this.confirmButton.click();
    await expect(this.confirmModal).toBeHidden({ timeout: AGENTS_TIMEOUTS.ui });
  }
}

/** Workspace > Agents (#agents). */
export class AgentsListPage extends AppShell {
  readonly root: Locator;
  readonly title: Locator;
  readonly newAgent: Locator;
  readonly newAgentCard: Locator;
  readonly search: Locator;
  readonly source: Locator;
  readonly sort: Locator;
  readonly count: Locator;
  readonly cards: Locator;
  readonly empty: Locator;
  readonly builder: Locator;

  constructor(page: Page) {
    super(page);
    const id = (testId: string) => page.getByTestId(testId);
    this.root = id(AGENTS_IDS.agentsPage);
    this.title = this.root.getByTestId(AGENTS_IDS.pageTitle);
    this.newAgent = id(AGENTS_IDS.newAgent);
    this.newAgentCard = id(AGENTS_IDS.cardNewAgent);
    this.search = id(AGENTS_IDS.searchAgents);
    this.source = id(AGENTS_IDS.sourceFilter);
    this.sort = id(AGENTS_IDS.sortAgents);
    this.count = id(AGENTS_IDS.agentCount);
    this.cards = id(AGENTS_IDS.card);
    this.empty = id(AGENTS_IDS.emptyAgents);
    this.builder = id(AGENTS_IDS.builderPage);
  }

  async open(): Promise<void> {
    await this.goto(AGENTS_PATHS.agents);
    await this.waitReady();
  }

  async waitReady(): Promise<void> {
    await expect(this.root, 'Agents page is shown').toBeVisible({ timeout: AGENTS_TIMEOUTS.ready });
  }

  card(name: string): Locator {
    return this.cards.filter({ has: this.page.getByTestId(AGENTS_IDS.cardName).getByText(name, { exact: true }) });
  }

  cardById(id: string): Locator {
    return this.page.locator(`[data-testid="${AGENTS_IDS.card}"][data-agent-id="${id}"]`);
  }

  async cardNames(): Promise<string[]> {
    return (await this.cards.getByTestId(AGENTS_IDS.cardName).allInnerTexts()).map((n) => n.trim());
  }

  async filterSource(label: string): Promise<void> {
    await this.source.selectOption({ label });
  }

  async sortBy(label: 'Newest first' | 'Oldest first' | 'Name A–Z' | 'Most documents'): Promise<void> {
    await this.sort.selectOption({ label });
  }

  /**
   * New agent -> the four builder steps (Basics, Behavior, Knowledge, Review) -> Create agent.
   * Waits until the builder is gone (the app opens the new agent).
   */
  async createAgent(values: { name: string; client: string; source: string; instructions: string; starters?: string[] }): Promise<void> {
    await this.page.goto(AGENTS_PATHS.createAgent);
    const id = (testId: string) => this.page.getByTestId(testId);
    await expect(id(AGENTS_IDS.builderForm)).toBeVisible({ timeout: AGENTS_TIMEOUTS.ready });
    // 1. Basics
    await id(AGENTS_IDS.nameInput).fill(values.name);
    await id(AGENTS_IDS.clientInput).fill(values.client);
    await id(AGENTS_IDS.sourceSelect).selectOption({ label: values.source });
    await id(AGENTS_IDS.builderNext).click();
    // 2. Behavior
    await id(AGENTS_IDS.instructionsInput).fill(values.instructions);
    await id(AGENTS_IDS.builderNext).click();
    // 3. Knowledge (starters)
    for (const [i, s] of (values.starters ?? []).entries()) await id(AGENTS_IDS.starterInput(i + 1)).fill(s);
    await id(AGENTS_IDS.builderNext).click();
    // 4. Review
    await id(AGENTS_IDS.builderCreate).click();
    await expect(this.builder, 'builder closes after Create').toBeHidden({ timeout: AGENTS_TIMEOUTS.ui });
  }
}

/** Agent detail (#agent-<id>, with Overview / Knowledge / Configuration / Analytics tabs). */
export class AgentDetailPage extends AppShell {
  readonly root: Locator;
  readonly back: Locator;
  readonly title: Locator;
  readonly subtitle: Locator;
  readonly avatar: Locator;
  readonly pin: Locator;
  readonly startChat: Locator;
  readonly tabList: Locator;
  readonly tabs: { overview: Locator; knowledge: Locator; config: Locator; analytics: Locator };
  readonly kbCount: Locator;
  readonly navBack: Locator;
  readonly navForward: Locator;

  // Overview
  readonly stats: Locator;
  readonly instructions: Locator;
  readonly starters: Locator;
  readonly starterChips: Locator;
  readonly recentChats: Locator;

  // Knowledge
  readonly dropzone: Locator;
  readonly fileInput: Locator;
  readonly docTitle: Locator;
  readonly docContent: Locator;
  readonly addDoc: Locator;
  readonly docCount: Locator;
  readonly docTable: Locator;
  readonly docRows: Locator;
  readonly emptyDocs: Locator;

  // Configuration
  readonly configForm: Locator;
  readonly nameInput: Locator;
  readonly clientInput: Locator;
  readonly sourceSelect: Locator;
  readonly targetSelect: Locator;
  readonly descriptionInput: Locator;
  readonly instructionsInput: Locator;
  readonly toneConcise: Locator;
  readonly toneDetailed: Locator;
  readonly nameError: Locator;
  readonly saveButton: Locator;
  readonly discardButton: Locator;

  // Analytics
  readonly anTotal: Locator;
  readonly anAnswered: Locator;
  readonly anGaps: Locator;
  readonly anUpDown: Locator;
  readonly anChart: Locator;
  readonly anBars: Locator;

  constructor(page: Page) {
    super(page);
    const id = (testId: string) => page.getByTestId(testId);
    this.root = id(AGENTS_IDS.agentPage);
    this.back = id(AGENTS_IDS.backToAgents);
    this.title = id(AGENTS_IDS.agentTitle);
    this.subtitle = id(AGENTS_IDS.agentSubtitle);
    this.avatar = this.root.locator('.agent-hero .avatar');
    this.pin = id(AGENTS_IDS.pinDetail);
    this.startChat = id(AGENTS_IDS.startChat);
    this.tabList = this.root.getByRole('tablist');
    this.tabs = {
      overview: id(AGENTS_IDS.tabOverview),
      knowledge: id(AGENTS_IDS.tabKnowledge),
      config: id(AGENTS_IDS.tabConfig),
      analytics: id(AGENTS_IDS.tabAnalytics),
    };
    this.kbCount = id(AGENTS_IDS.kbCount);
    this.navBack = id(AGENTS_IDS.navBack);
    this.navForward = id(AGENTS_IDS.navForward);

    this.stats = id(AGENTS_IDS.stats);
    this.instructions = id(AGENTS_IDS.instructions);
    this.starters = id(AGENTS_IDS.starters);
    this.starterChips = id(AGENTS_IDS.starterChip);
    this.recentChats = id(AGENTS_IDS.recentChats);

    this.dropzone = id(AGENTS_IDS.dropzone);
    this.fileInput = id(AGENTS_IDS.fileInput);
    this.docTitle = id(AGENTS_IDS.docTitle);
    this.docContent = id(AGENTS_IDS.docContent);
    this.addDoc = id(AGENTS_IDS.addDoc);
    this.docCount = id(AGENTS_IDS.docCount);
    this.docTable = id(AGENTS_IDS.docTable);
    this.docRows = id(AGENTS_IDS.docRow);
    this.emptyDocs = id(AGENTS_IDS.emptyDocs);

    this.configForm = id(AGENTS_IDS.configForm);
    this.nameInput = id(AGENTS_IDS.nameInput);
    this.clientInput = id(AGENTS_IDS.clientInput);
    this.sourceSelect = id(AGENTS_IDS.sourceSelect);
    this.targetSelect = id(AGENTS_IDS.targetSelect);
    this.descriptionInput = id(AGENTS_IDS.descriptionInput);
    this.instructionsInput = id(AGENTS_IDS.instructionsInput);
    this.toneConcise = id(AGENTS_IDS.toneConcise);
    this.toneDetailed = id(AGENTS_IDS.toneDetailed);
    this.nameError = id(AGENTS_IDS.nameError);
    this.saveButton = id(AGENTS_IDS.saveConfig);
    this.discardButton = id(AGENTS_IDS.discardConfig);

    this.anTotal = id(AGENTS_IDS.anTotal);
    this.anAnswered = id(AGENTS_IDS.anAnswered);
    this.anGaps = id(AGENTS_IDS.anGaps);
    this.anUpDown = id(AGENTS_IDS.anUpDown);
    this.anChart = id(AGENTS_IDS.anChart);
    this.anBars = id(AGENTS_IDS.anBar);
  }

  /** Opens the agent (optionally on a tab) and waits for its header. */
  async open(agentId: string, tab?: 'knowledge' | 'config' | 'analytics'): Promise<void> {
    await this.goto(AGENTS_PATHS.agent(agentId, tab));
    await this.waitReady();
  }

  async waitReady(): Promise<void> {
    await expect(this.title, 'agent page is shown').toBeVisible({ timeout: AGENTS_TIMEOUTS.ready });
  }

  async selectTab(tab: 'overview' | 'knowledge' | 'config' | 'analytics'): Promise<void> {
    await this.tabs[tab].click();
    await expect(this.tabs[tab]).toHaveAttribute('aria-selected', 'true');
  }

  stat(testId: string): Locator {
    return this.page.getByTestId(testId);
  }

  /** Number shown on a stat card ("75%" -> 75). */
  async statNumber(testId: string): Promise<number> {
    const text = (await this.stat(testId).innerText()).trim();
    const n = Number(text.replace(/[,%]/g, ''));
    expect(Number.isFinite(n), `stat ${testId} shows a number ("${text}")`).toBe(true);
    return n;
  }

  /** "3 / 1" on Analytics -> { up: 3, down: 1 }. */
  async upDown(): Promise<{ up: number; down: number }> {
    const text = (await this.anUpDown.innerText()).trim();
    const m = text.match(/(\d+)\s*\/\s*(\d+)/);
    expect(m, `helpful / not helpful reads "<n> / <n>" ("${text}")`).not.toBeNull();
    return { up: Number(m![1]), down: Number(m![2]) };
  }

  async starterTexts(): Promise<string[]> {
    return (await this.starterChips.allInnerTexts()).map((s) => s.trim());
  }

  /** Recent chats panel entries (title links), in order. */
  recentChatLinks(): Locator {
    return this.recentChats.locator('a[href^="#chat-"]');
  }

  // ---------- Knowledge ----------

  docRow(name: string): Locator {
    return this.docRows.filter({ has: this.page.getByTestId(AGENTS_IDS.docName).getByText(name, { exact: true }) });
  }

  async docNames(): Promise<string[]> {
    return (await this.docRows.getByTestId(AGENTS_IDS.docName).allInnerTexts()).map((n) => n.trim());
  }

  /** Chooses files in the Knowledge tab's upload input (same as Browse). */
  async upload(files: UploadFile[]): Promise<void> {
    await this.fileInput.setInputFiles(files);
  }

  /** Drops files on the upload area, like dragging them from the desktop. */
  async dropFiles(files: UploadFile[]): Promise<void> {
    const payload = files.map((f) => ({ name: f.name, type: f.mimeType, data: f.buffer.toString('base64') }));
    const dataTransfer = await this.page.evaluateHandle((list) => {
      const dt = new DataTransfer();
      for (const f of list) {
        const bytes = Uint8Array.from(atob(f.data), (c) => c.charCodeAt(0));
        dt.items.add(new File([bytes], f.name, { type: f.type }));
      }
      return dt;
    }, payload);
    await this.dropzone.dispatchEvent('dragenter', { dataTransfer });
    await this.dropzone.dispatchEvent('dragover', { dataTransfer });
    await this.dropzone.dispatchEvent('drop', { dataTransfer });
  }

  /** "Add text" card: adds a document from pasted text. */
  async pasteDocument(title: string, content: string): Promise<void> {
    await this.docTitle.fill(title);
    await this.docContent.fill(content);
    await this.addDoc.click();
  }

  async deleteDocument(name: string): Promise<void> {
    await this.docRow(name).getByTestId(AGENTS_IDS.deleteDoc).click();
    await expect(this.confirmModal).toBeVisible();
    await this.confirmButton.click();
    await expect(this.confirmModal).toBeHidden({ timeout: AGENTS_TIMEOUTS.ui });
  }

  // ---------- Configuration ----------

  starterInput(n: number): Locator {
    return this.page.getByTestId(AGENTS_IDS.starterInput(n));
  }

  starterError(n: number): Locator {
    return this.page.getByTestId(AGENTS_IDS.starterError(n));
  }

  async save(): Promise<void> {
    await this.saveButton.click();
  }

  /** Saves and waits for "Changes saved". */
  async saveOk(): Promise<void> {
    await this.save();
    await expect(this.toast(AGENTS_TEXT.changesSaved), 'success message').toBeVisible({ timeout: AGENTS_TIMEOUTS.ui });
  }
}

/** Rates the n-th answer (0-based) in the open chat; "down" picks the first reason and sends it. */
export async function rateAnswer(page: Page, index: number, rating: 'up' | 'down'): Promise<void> {
  const answer = page.getByTestId(AGENTS_IDS.assistantMessage).nth(index);
  await answer.getByTestId(rating === 'up' ? AGENTS_IDS.thumbsUp : AGENTS_IDS.thumbsDown).click();
  if (rating === 'down') {
    const modal = page.getByTestId(AGENTS_IDS.feedbackModal);
    if (await modal.isVisible({ timeout: 3_000 }).catch(() => false)) {
      await modal.getByTestId(AGENTS_IDS.feedbackReason1).check();
      await modal.getByTestId(AGENTS_IDS.submitFeedback).click();
      await expect(modal).toBeHidden({ timeout: AGENTS_TIMEOUTS.ui });
    }
  }
  await expect(answer.getByTestId(rating === 'up' ? AGENTS_IDS.thumbsUp : AGENTS_IDS.thumbsDown)).toHaveAttribute('aria-pressed', 'true');
}
