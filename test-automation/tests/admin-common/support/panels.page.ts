import { expect, type Locator, type Page, type Response } from '@playwright/test';
import { adminSession, type Row, type SignedIn } from '../../dashboard/support/admin-api';
import { seedSession } from '../../dashboard/support/admin-dashboard.page';
import { gotoAdminPage } from '../../dashboard/support/admin-navigation';
import {
  PANEL_IDS,
  PANEL_PATHS,
  PANEL_TEXT,
  PANEL_TIMEOUTS,
  PANELS,
  STORAGE,
  type Panel,
  type PolicyKey,
} from './panels-config';

/** A table read as one object per row, keyed by column header. */
export type TableRow = Record<string, string>;

export async function readTable(table: Locator): Promise<TableRow[]> {
  return table.evaluate((t) => {
    const heads = [...t.querySelectorAll('thead th')].map((th) => (th.textContent ?? '').trim());
    return [...t.querySelectorAll('tbody tr')].map((tr) =>
      Object.fromEntries([...tr.children].map((td, i) => [heads[i] || `col${i}`, (td as HTMLElement).innerText.trim()])),
    );
  });
}

/** First whole number in a text ("1,050 records" -> 1050). */
export function numberIn(text: string): number {
  const m = text.match(/\d[\d,]*/);
  expect(m, `"${text}" shows a number`).not.toBeNull();
  return Number(m![0].replace(/,/g, ''));
}

/**
 * The admin console frame shared by every panel: signing in, sidebar, header, theme button,
 * toasts and the confirm dialog.
 */
export class AdminConsole {
  readonly layout: Locator;
  readonly nav: Locator;
  readonly main: Locator;
  readonly pageTitle: Locator;
  readonly crumb: Locator;
  readonly themeButton: Locator;
  readonly logoutButton: Locator;
  readonly toasts: Locator;
  readonly errorToasts: Locator;
  readonly confirmModal: Locator;
  readonly confirmTitle: Locator;
  readonly confirmMessage: Locator;
  readonly confirmButton: Locator;
  readonly confirmCancel: Locator;
  readonly accessDenied: Locator;
  readonly loginEmail: Locator;
  readonly loadingDatabase: Locator;
  session?: SignedIn;

  constructor(readonly page: Page) {
    const id = (testId: string) => page.getByTestId(testId);
    this.layout = id(PANEL_IDS.layout);
    this.nav = id(PANEL_IDS.nav);
    this.main = id(PANEL_IDS.main);
    this.pageTitle = this.layout.getByTestId(PANEL_IDS.pageTitle);
    this.crumb = this.layout.locator('.adm-crumb');
    this.themeButton = id(PANEL_IDS.theme).first();
    this.logoutButton = id(PANEL_IDS.logout);
    this.toasts = id(PANEL_IDS.toasts);
    this.errorToasts = id(PANEL_IDS.toastError);
    this.confirmModal = id(PANEL_IDS.confirmModal);
    this.confirmTitle = this.confirmModal.getByTestId(PANEL_IDS.modalTitle);
    this.confirmMessage = this.confirmModal.getByTestId(PANEL_IDS.modalMessage);
    this.confirmButton = this.confirmModal.getByTestId(PANEL_IDS.confirm);
    this.confirmCancel = this.confirmModal.getByTestId(PANEL_IDS.cancel);
    this.accessDenied = id(PANEL_IDS.accessDenied);
    this.loginEmail = id(PANEL_IDS.loginEmail);
    this.loadingDatabase = page.getByText(PANEL_TEXT.loadingDatabase).filter({ visible: true });
  }

  toast(text: string | RegExp): Locator {
    return this.toasts.getByText(text);
  }

  navItem(panel: Panel | string): Locator {
    return this.page.getByTestId(PANEL_IDS.navItem(typeof panel === 'string' ? panel : panel.key));
  }

  /** Sidebar items that are highlighted (aria-current="page"). */
  highlightedNav(): Locator {
    return this.nav.locator('[aria-current="page"]');
  }

  /** Signs the admin in through the API (no login form) and opens `path`. */
  async openAsAdmin(path: string = PANEL_PATHS.erpData): Promise<SignedIn> {
    this.session = await adminSession();
    await seedSession(this.page, this.session);
    await this.goto(path);
    return this.session;
  }

  get adminEmail(): string {
    return this.session?.user.email ?? process.env.ADMIN_USERNAME ?? '';
  }

  async goto(path: string): Promise<void> {
    await this.page.goto(path);
    await this.waitForApp();
  }

  /** The app has started (signed in or on the login page) and is not loading the ERP database. */
  async waitForApp(): Promise<void> {
    await expect(this.page.locator('#app, body').first()).not.toBeEmpty({ timeout: PANEL_TIMEOUTS.ready });
    await expect(this.loadingDatabase).toHaveCount(0, { timeout: PANEL_TIMEOUTS.ready });
  }

  async reload(): Promise<void> {
    await this.page.reload();
    await this.waitForApp();
  }

  /** The panel is shown: right title, right sidebar item highlighted. */
  async expectPanel(panel: Panel): Promise<void> {
    await expect(this.layout, `${panel.label}: admin console shown`).toBeVisible({ timeout: PANEL_TIMEOUTS.ready });
    await expect(this.pageTitle, `${panel.label}: page title`).toHaveText(panel.title, { timeout: PANEL_TIMEOUTS.ui });
    await expect(this.highlightedNav(), `${panel.label}: only one sidebar item highlighted`).toHaveCount(1);
    await expect(this.navItem(panel), `${panel.label}: sidebar item highlighted`).toHaveAttribute('aria-current', 'page');
    expect(new URL(this.page.url()).hash, `${panel.label}: URL hash`).toBe(panel.hash);
  }

  /** Current theme: the data-theme attribute, else "dark" / "light" from the class list or the system. */
  async theme(): Promise<string> {
    return this.page.evaluate(
      () =>
        document.documentElement.getAttribute('data-theme') ??
        document.body.getAttribute('data-theme') ??
        (document.documentElement.classList.contains('dark') || matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'),
    );
  }

  /** Clicks Log out and waits for the login page. */
  async logout(): Promise<void> {
    await this.logoutButton.click();
    await expect(this.loginEmail, 'login page shown').toBeVisible({ timeout: PANEL_TIMEOUTS.ready });
  }

  /**
   * Signs in again in this tab after a log out (API sign-in, session written to storage).
   * Use a fresh adminSession() result: logging out ends the old token.
   */
  async signInAgain(session: SignedIn, path: string): Promise<void> {
    this.session = session;
    await this.page.evaluate(
      ({ key, value }) => localStorage.setItem(key, value),
      {
        key: STORAGE.session,
        value: JSON.stringify({ userId: session.user.id, email: session.user.email, token: session.token, remember: true, provider: 'Email', at: Date.now() }),
      },
    );
    await this.page.reload();
    await this.waitForApp();
    await this.page.goto(path);
    await this.waitForApp();
  }

  /** Waits for the next response whose URL contains `urlPart` (and method, if given). */
  waitForApi(urlPart: string, method?: string, timeout = PANEL_TIMEOUTS.server): Promise<Response> {
    return this.page.waitForResponse((r) => r.url().includes(urlPart) && (!method || r.request().method() === method), { timeout });
  }
}

/** Admin console > ERP Data: card grid, records view, company view and the Add record form. */
export class ErpDataPage extends AdminConsole {
  readonly cardGrid: Locator;
  readonly cards: Locator;
  readonly back: Locator;
  readonly tableName: Locator;
  readonly addRecord: Locator;
  readonly search: Locator;
  readonly rowCount: Locator;
  readonly pageLabel: Locator;
  readonly prev: Locator;
  readonly next: Locator;
  readonly grid: Locator;
  readonly rows: Locator;
  readonly empty: Locator;
  readonly subtitle: Locator;
  readonly companySections: Locator;
  readonly companyCards: Locator;
  readonly deleteCompanyButton: Locator;
  readonly form: RecordForm;

  constructor(page: Page) {
    super(page);
    const id = (testId: string) => page.getByTestId(testId);
    this.cardGrid = id(PANEL_IDS.collectionCards);
    this.cards = id(PANEL_IDS.collectionCard);
    this.back = id(PANEL_IDS.back);
    this.tableName = id(PANEL_IDS.tableName);
    this.addRecord = id(PANEL_IDS.addRecord);
    this.search = id(PANEL_IDS.search);
    this.rowCount = id(PANEL_IDS.rowCount);
    this.pageLabel = id(PANEL_IDS.pageLabel);
    this.prev = id(PANEL_IDS.prev);
    this.next = id(PANEL_IDS.next);
    this.grid = id(PANEL_IDS.grid);
    this.rows = id(PANEL_IDS.row);
    this.empty = id(PANEL_IDS.empty);
    this.subtitle = this.layout.locator('.adm-body > p.card-sub').first();
    this.companySections = id(PANEL_IDS.companySections);
    this.companyCards = id(PANEL_IDS.companySection);
    this.deleteCompanyButton = id(PANEL_IDS.deleteCompany);
    this.form = new RecordForm(page);
  }

  /** Opens ERP Data (signing in first when needed) and waits for the card grid. */
  async open(): Promise<void> {
    if (!this.session) await this.openAsAdmin(PANEL_PATHS.erpData);
    else await gotoAdminPage(this.page, PANEL_PATHS.erpData);
    await this.waitForCards();
  }

  async waitForCards(): Promise<void> {
    await this.waitForApp();
    await expect(this.cardGrid, 'ERP data collection cards').toBeVisible({ timeout: PANEL_TIMEOUTS.ready });
  }

  card(label: string): Locator {
    return this.cards.filter({ has: this.page.locator('strong', { hasText: new RegExp(`^${escapeRe(label)}$`) }) });
  }

  /** Card titles, in page order. */
  async cardTitles(): Promise<string[]> {
    return this.cards.locator('strong').allInnerTexts().then((t) => t.map((s) => s.trim()));
  }

  /** Count badge of a card. */
  async cardCount(label: string): Promise<number> {
    return numberIn(await this.card(label).locator('.badge').innerText());
  }

  /** Count badge of every card, by title. */
  async cardCounts(): Promise<Record<string, number>> {
    const out: Record<string, number> = {};
    for (const title of await this.cardTitles()) out[title] = await this.cardCount(title);
    return out;
  }

  cardSubtitle(label: string): Locator {
    return this.card(label).locator('small');
  }

  /** Clicks a collection card and waits for its records view. */
  async openCollection(label: string): Promise<void> {
    await this.card(label).click();
    await this.waitForRecords(label);
  }

  async waitForRecords(label?: string): Promise<void> {
    if (label) await expect(this.tableName, `${label} opened`).toHaveText(label, { timeout: PANEL_TIMEOUTS.ui });
    await expect(this.grid).toBeVisible({ timeout: PANEL_TIMEOUTS.ui });
  }

  /** "Back to ERP Data" / "Back to <company>" / "All companies". */
  async goBack(): Promise<void> {
    await this.back.click();
  }

  /** Column headers of the records table (without "Actions"). */
  async headers(): Promise<string[]> {
    const all = await this.grid.locator('thead th').allInnerTexts();
    return all.map((h) => h.trim()).filter((h) => h && h !== 'Actions');
  }

  /** Rows on this page, keyed by header. */
  async readRows(): Promise<TableRow[]> {
    return readTable(this.grid);
  }

  /** Values of one column on this page (header as shown, e.g. "company id"). */
  async columnValues(header: string): Promise<string[]> {
    return (await this.readRows()).map((r) => r[header]);
  }

  async countShown(): Promise<number> {
    return numberIn(await this.rowCount.innerText());
  }

  /** "Page 2 of 3" -> { page: 2, pages: 3 }. */
  async pageInfo(): Promise<{ page: number; pages: number }> {
    const text = await this.pageLabel.innerText();
    const m = text.match(/Page (\d+) of (\d+)/);
    expect(m, `page label "${text}"`).not.toBeNull();
    return { page: Number(m![1]), pages: Number(m![2]) };
  }

  /** Types a search term (the table updates on every keystroke). */
  async searchFor(text: string): Promise<void> {
    await this.search.fill(text);
  }

  /** The row whose first cell (primary key) is `id`. */
  row(id: string): Locator {
    return this.rows.filter({ has: this.page.locator('td:first-child', { hasText: new RegExp(`^${escapeRe(id)}$`) }) });
  }

  /** Opens a company's own view from the Companies collection (search + Open). */
  async openCompany(companyId: string): Promise<void> {
    if (!(await this.tableName.isVisible().catch(() => false))) await this.openCollection('Companies');
    await this.searchFor(companyId);
    await this.row(companyId).getByTestId(PANEL_IDS.openCompany).click();
    await expect(this.companySections, `company ${companyId} view`).toBeVisible({ timeout: PANEL_TIMEOUTS.ui });
  }

  companyCard(label: string): Locator {
    return this.companyCards.filter({ has: this.page.locator('strong', { hasText: new RegExp(`^${escapeRe(label)}$`) }) });
  }

  async companyCardCount(label: string): Promise<number> {
    return numberIn(await this.companyCard(label).locator('.badge').innerText());
  }

  /** Company name heading in the company view. */
  companyHeading(): Locator {
    return this.layout.locator('.erp-company-summary h2');
  }

  /** Opens Add record and waits for the form. */
  async openAddRecord(): Promise<void> {
    await this.addRecord.click();
    await expect(this.form.modal, 'Add record form').toBeVisible({ timeout: PANEL_TIMEOUTS.ui });
  }

  /** Every row of the open collection, page by page (Next until disabled). Returns them in order. */
  async readAllPages(maxPages = 100): Promise<TableRow[]> {
    const all: TableRow[] = [];
    for (let i = 0; i < maxPages; i++) {
      all.push(...(await this.readRows()));
      if (await this.next.isDisabled()) break;
      const { page } = await this.pageInfo();
      await this.next.click();
      await expect(this.pageLabel).toContainText(`Page ${page + 1} of`);
    }
    return all;
  }
}

/** Add record form (modal-x-erp-record). */
export class RecordForm {
  readonly modal: Locator;
  readonly title: Locator;
  readonly save: Locator;
  readonly cancel: Locator;
  readonly close: Locator;
  readonly banner: Locator;
  readonly fields: Locator;

  constructor(readonly page: Page) {
    this.modal = page.getByTestId(PANEL_IDS.recordModal);
    this.title = this.modal.getByTestId(PANEL_IDS.modalTitle);
    this.save = this.modal.getByTestId(PANEL_IDS.saveRecord);
    this.cancel = this.modal.getByTestId(PANEL_IDS.cancel);
    this.close = this.modal.getByTestId(PANEL_IDS.modalClose);
    this.banner = this.modal.locator('.banner[role="alert"]');
    this.fields = this.modal.locator('[data-testid^="erp-record-field-"]');
  }

  field(column: string): Locator {
    return this.modal.getByTestId(PANEL_IDS.recordField(column));
  }

  error(column: string): Locator {
    return this.modal.getByTestId(PANEL_IDS.recordError(column));
  }

  /** Column names of the form's fields, in order. */
  async fieldNames(): Promise<string[]> {
    return (await this.fields.evaluateAll((els) => els.map((e) => e.getAttribute('data-testid') ?? ''))).map((t) =>
      t.replace(/^erp-record-field-/, ''),
    );
  }

  /** Columns marked "Required". */
  async requiredFields(): Promise<string[]> {
    return this.modal.evaluate((m) =>
      [...m.querySelectorAll('label.lbl')]
        .filter((l) => /required/i.test(l.textContent ?? ''))
        .map((l) => (l.getAttribute('for') ?? '').replace(/^erp-record-/, '')),
    );
  }

  /** Fills the form: selects for foreign keys, inputs for the rest. Columns not in `record` are left as they are. */
  async fill(record: Row): Promise<void> {
    for (const [column, value] of Object.entries(record)) {
      const field = this.field(column);
      if (!(await field.count())) continue;
      if (await field.evaluate((el) => (el as HTMLInputElement).readOnly)) continue;
      const tag = await field.evaluate((el) => el.tagName);
      const text = value == null ? '' : String(value);
      if (tag === 'SELECT') await field.selectOption(text);
      else await field.fill(text);
    }
  }

  /** Clicks Save and waits for the server's answer (POST /api/data/records). */
  async submit(): Promise<Response> {
    const answer = this.page.waitForResponse(
      (r) => r.url().includes('/api/data/records') && r.request().method() === 'POST',
      { timeout: PANEL_TIMEOUTS.server },
    );
    await this.save.click();
    return answer;
  }

  /** Text of every field error shown, by column. */
  async errors(): Promise<Record<string, string>> {
    return this.modal.evaluate((m) =>
      Object.fromEntries(
        [...m.querySelectorAll('[data-testid^="erp-record-error-"]')]
          .map((e) => [(e.getAttribute('data-testid') ?? '').replace(/^erp-record-error-/, ''), (e.textContent ?? '').trim()])
          .filter(([, text]) => text),
      ),
    );
  }
}

/** One row of the Audit log table. */
export interface AuditRow {
  time: string;
  actor: string;
  action: string;
  detail: string;
}

/** Admin console > Audit log. */
export class AuditLogPage extends AdminConsole {
  readonly search: Locator;
  readonly actionFilter: Locator;
  readonly count: Locator;
  readonly exportButton: Locator;
  readonly table: Locator;
  readonly rows: Locator;
  readonly empty: Locator;

  constructor(page: Page) {
    super(page);
    const id = (testId: string) => page.getByTestId(testId);
    this.search = id(PANEL_IDS.auditSearch);
    this.actionFilter = id(PANEL_IDS.auditAction);
    this.count = id(PANEL_IDS.auditCount);
    this.exportButton = id(PANEL_IDS.exportAudit);
    this.table = id(PANEL_IDS.auditTable);
    this.rows = id(PANEL_IDS.auditRow);
    this.empty = id(PANEL_IDS.auditEmpty);
  }

  /** Opens the Audit log (signing in first when needed) with a fresh event list. */
  async open(): Promise<void> {
    if (!this.session) await this.openAsAdmin(PANEL_PATHS.audit);
    else await gotoAdminPage(this.page, PANEL_PATHS.audit);
    await this.waitReady();
  }

  async waitReady(): Promise<void> {
    await this.waitForApp();
    await expect(this.table, 'audit table').toBeVisible({ timeout: PANEL_TIMEOUTS.ready });
  }

  async readRows(): Promise<AuditRow[]> {
    return (await readTable(this.table)).map((r) => ({ time: r.Time, actor: r.Actor, action: r.Action, detail: r.Detail }));
  }

  async countShown(): Promise<number> {
    return numberIn(await this.count.innerText());
  }

  /** Options of the action dropdown (labels, in order). */
  async actionOptions(): Promise<string[]> {
    return (await this.actionFilter.locator('option').allInnerTexts()).map((o) => o.trim());
  }

  async filterAction(action: string): Promise<void> {
    await this.actionFilter.selectOption({ label: action });
  }

  async searchFor(text: string): Promise<void> {
    await this.search.fill(text);
  }
}

/** Admin console > Settings. */
export class SettingsPage extends AdminConsole {
  readonly exportSql: Locator;
  readonly restoreDb: Locator;
  readonly resetData: Locator;
  readonly sections: Locator;

  constructor(page: Page) {
    super(page);
    this.exportSql = page.getByTestId(PANEL_IDS.exportSql);
    this.restoreDb = page.getByTestId(PANEL_IDS.restoreDb);
    this.resetData = page.getByTestId(PANEL_IDS.resetData);
    this.sections = this.layout.locator('section.card');
  }

  async open(): Promise<void> {
    if (!this.session) await this.openAsAdmin(PANEL_PATHS.settings);
    else await gotoAdminPage(this.page, PANEL_PATHS.settings);
    await this.waitReady();
  }

  async waitReady(): Promise<void> {
    await this.waitForApp();
    await expect(this.toggle('allowLive'), 'permission toggles').toBeAttached({ timeout: PANEL_TIMEOUTS.ready });
  }

  section(heading: string): Locator {
    return this.sections.filter({ has: this.page.getByRole('heading', { name: heading, exact: true }) });
  }

  /** The switch input (role="switch") of a permission. */
  toggle(key: PolicyKey): Locator {
    return this.page.getByTestId(PANEL_IDS.policySwitch(key));
  }

  /** The row of a permission (title + description + switch). */
  toggleRow(key: PolicyKey): Locator {
    return this.page.locator('.switch-row').filter({ has: this.toggle(key) });
  }

  async isOn(key: PolicyKey): Promise<boolean> {
    return this.toggle(key).isChecked();
  }

  /** Clicks a permission switch and returns the server's answer (PUT /api/admin/policy). */
  async flip(key: PolicyKey): Promise<Response> {
    const answer = this.waitForApi('/api/admin/policy', 'PUT');
    await this.clickSwitch(key);
    return answer;
  }

  /** Clicks the switch without waiting (the input itself is styled; the click goes to it). */
  async clickSwitch(key: PolicyKey): Promise<void> {
    await this.toggle(key).click({ force: true });
  }

  /** Turns a permission on/off through the page (no-op when already there). */
  async setTo(key: PolicyKey, on: boolean): Promise<void> {
    if ((await this.isOn(key)) === on) return;
    const res = await this.flip(key);
    expect(res.status(), `${key} = ${on} saved`).toBeLessThan(300);
    await expect(this.toggle(key)).toBeChecked({ checked: on, timeout: PANEL_TIMEOUTS.ui });
  }
}

/** Normal-user workspace: the parts the permission toggles change. */
export class Workspace {
  readonly composer: Locator;
  readonly modelPicker: Locator;
  readonly modelName: Locator;
  readonly modelLive: Locator;
  readonly modelLocal: Locator;
  readonly agentsPage: Locator;
  readonly newAgent: Locator;
  readonly cardNewAgent: Locator;
  readonly createFirstAgent: Locator;
  readonly builderPage: Locator;
  readonly accessDenied: Locator;
  readonly dropzone: Locator;
  readonly fileInput: Locator;
  readonly pasteForm: Locator;
  readonly docTitle: Locator;
  readonly docContent: Locator;
  readonly addDoc: Locator;
  readonly uploadsDisabled: Locator;
  readonly toasts: Locator;
  readonly loadingDatabase: Locator;

  constructor(readonly page: Page) {
    const id = (testId: string) => page.getByTestId(testId);
    this.composer = id(PANEL_IDS.composer);
    this.modelPicker = id(PANEL_IDS.modelPicker);
    this.modelName = id(PANEL_IDS.modelName);
    this.modelLive = id(PANEL_IDS.modelLive);
    this.modelLocal = id(PANEL_IDS.modelLocal);
    this.agentsPage = id(PANEL_IDS.agentsPage);
    this.newAgent = id(PANEL_IDS.newAgent);
    this.cardNewAgent = id(PANEL_IDS.cardNewAgent);
    this.createFirstAgent = id(PANEL_IDS.createFirstAgent);
    this.builderPage = id(PANEL_IDS.builderPage);
    this.accessDenied = id(PANEL_IDS.accessDenied);
    this.dropzone = id(PANEL_IDS.dropzone);
    this.fileInput = id(PANEL_IDS.fileInput);
    this.pasteForm = id(PANEL_IDS.pasteForm);
    this.docTitle = id(PANEL_IDS.docTitle);
    this.docContent = id(PANEL_IDS.docContent);
    this.addDoc = id(PANEL_IDS.addDoc);
    this.uploadsDisabled = id(PANEL_IDS.uploadsDisabled);
    this.toasts = id(PANEL_IDS.toasts);
    this.loadingDatabase = page.getByText(PANEL_TEXT.loadingDatabase).filter({ visible: true });
  }

  async goto(path: string): Promise<void> {
    await this.page.goto(path);
    await expect(this.page.locator('#app, body').first()).not.toBeEmpty({ timeout: PANEL_TIMEOUTS.ready });
    await expect(this.loadingDatabase).toHaveCount(0, { timeout: PANEL_TIMEOUTS.ready });
  }

  /** Opens the model picker in the chat workspace. */
  async openModelPicker(): Promise<void> {
    await this.goto(PANEL_PATHS.chat);
    await expect(this.composer).toBeVisible({ timeout: PANEL_TIMEOUTS.ready });
    // A click right after the page renders (or after a policy re-render) can be lost; reopen until the menu shows.
    await expect(async () => {
      if (!(await this.modelLive.isVisible())) {
        await this.page.keyboard.press('Escape');
        await this.modelPicker.click();
      }
      await expect(this.modelLive).toBeVisible({ timeout: 3_000 });
    }).toPass({ timeout: PANEL_TIMEOUTS.ui * 2 });
  }

  /** Is the Nova Live option usable (not aria-disabled)? */
  async liveSelectable(): Promise<boolean> {
    return (await this.modelLive.getAttribute('aria-disabled')) !== 'true';
  }

  /** Is any create-agent control shown on the Agents page? */
  async createAgentControls(): Promise<number> {
    await this.goto(PANEL_PATHS.workspaceAgents);
    await expect(this.agentsPage).toBeVisible({ timeout: PANEL_TIMEOUTS.ready });
    return (await this.newAgent.count()) + (await this.cardNewAgent.count()) + (await this.createFirstAgent.count());
  }
}

/** Opens each panel in turn by its sidebar item. */
export async function clickPanel(console: AdminConsole, panel: Panel): Promise<void> {
  await console.navItem(panel).click();
  await console.expectPanel(panel);
}

export { PANELS };

function escapeRe(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
