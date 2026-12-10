import { expect, type Locator, type Page, type Response } from '@playwright/test';
import { adminSession, type SignedIn } from '../../dashboard/support/admin-api';
import { seedSession } from '../../dashboard/support/admin-dashboard.page';
import { gotoAdminPage, trackAdminLoads } from '../../dashboard/support/admin-navigation';
import { USERS_IDS, USERS_PATHS, USERS_TEXT, USERS_TIMEOUTS } from './users-config';

/** One row of the Users table, as shown on screen. */
export interface UserRowView {
  id: string;
  name: string;
  email: string;
  role: string;
  provider: string;
  status: string;
  lastSignIn: string;
  chats: string;
  /** Labels of the action buttons in the row. */
  actions: string[];
  /** Labels of the action buttons that are disabled. */
  disabled: string[];
}

export interface UserFormValues {
  name?: string;
  email?: string;
  role?: 'User' | 'Admin';
  password?: string;
}

const isUserWrite = (r: Response) => /\/api\/users(\/|$)/.test(new URL(r.url()).pathname) && r.request().method() !== 'GET';

/** Admin console > Users (#admin-users). */
export class UsersPage {
  readonly layout: Locator;
  readonly nav: Locator;
  readonly navUsers: Locator;
  readonly title: Locator;
  readonly search: Locator;
  readonly roleFilter: Locator;
  readonly statusFilter: Locator;
  readonly count: Locator;
  readonly addButton: Locator;
  readonly table: Locator;
  readonly rows: Locator;
  readonly empty: Locator;
  readonly toasts: Locator;
  readonly loadingDatabase: Locator;

  // Add / Edit modal
  readonly modal: Locator;
  readonly modalTitle: Locator;
  readonly nameInput: Locator;
  readonly emailInput: Locator;
  readonly roleSelect: Locator;
  readonly passwordInput: Locator;
  readonly saveButton: Locator;
  readonly cancelButton: Locator;
  readonly closeButton: Locator;
  readonly nameError: Locator;
  readonly emailError: Locator;
  readonly roleError: Locator;
  readonly passwordError: Locator;

  // Confirm dialog
  readonly confirmModal: Locator;
  readonly confirmMessage: Locator;
  readonly confirmButton: Locator;
  readonly confirmCancel: Locator;

  constructor(readonly page: Page) {
    const id = (testId: string) => page.getByTestId(testId);
    this.layout = id(USERS_IDS.layout);
    this.nav = id(USERS_IDS.nav);
    this.navUsers = id(USERS_IDS.navUsers);
    this.title = this.layout.getByTestId(USERS_IDS.pageTitle);
    this.search = id(USERS_IDS.search);
    this.roleFilter = id(USERS_IDS.roleFilter);
    this.statusFilter = id(USERS_IDS.statusFilter);
    this.count = id(USERS_IDS.count);
    this.addButton = id(USERS_IDS.addUser);
    this.table = id(USERS_IDS.table);
    this.rows = id(USERS_IDS.row);
    this.empty = id(USERS_IDS.empty);
    this.toasts = id(USERS_IDS.toasts);
    this.loadingDatabase = page.getByText(USERS_TEXT.loadingDatabase).filter({ visible: true });

    this.modal = id(USERS_IDS.userModal);
    this.modalTitle = this.modal.getByTestId(USERS_IDS.modalTitle);
    this.nameInput = this.modal.getByTestId(USERS_IDS.nameInput);
    this.emailInput = this.modal.getByTestId(USERS_IDS.emailInput);
    this.roleSelect = this.modal.getByTestId(USERS_IDS.roleSelect);
    this.passwordInput = this.modal.getByTestId(USERS_IDS.passwordInput);
    this.saveButton = this.modal.getByTestId(USERS_IDS.save);
    this.cancelButton = this.modal.getByTestId(USERS_IDS.cancel);
    this.closeButton = this.modal.getByTestId(USERS_IDS.modalClose);
    this.nameError = this.modal.getByTestId(USERS_IDS.nameError);
    this.emailError = this.modal.getByTestId(USERS_IDS.emailError);
    this.roleError = this.modal.getByTestId(USERS_IDS.roleError);
    this.passwordError = this.modal.getByTestId(USERS_IDS.passwordError);

    this.confirmModal = id(USERS_IDS.confirmModal);
    this.confirmMessage = this.confirmModal.getByTestId(USERS_IDS.modalMessage);
    this.confirmButton = this.confirmModal.getByTestId(USERS_IDS.confirm);
    this.confirmCancel = this.confirmModal.getByTestId(USERS_IDS.cancel);
    trackAdminLoads(page);
  }

  // ---------- Opening ----------

  /** Signs the admin in through the API (no login form) and opens the Users page. */
  async openAsAdmin(): Promise<SignedIn> {
    const session = await adminSession();
    await seedSession(this.page, session);
    await this.goto();
    return session;
  }

  /** Opens the Users page; inside the app it waits for a fresh users list. */
  async goto(): Promise<void> {
    await gotoAdminPage(this.page, USERS_PATHS.users);
    await this.waitReady();
  }

  async waitReady(timeout = USERS_TIMEOUTS.ready): Promise<void> {
    await expect(this.table, 'users table is shown').toBeVisible({ timeout });
    await expect(this.loadingDatabase).toHaveCount(0, { timeout });
  }

  /** Browser refresh (F5): users are loaded again from the server. */
  async reload(): Promise<void> {
    await this.page.reload();
    await this.waitReady();
  }

  // ---------- Reading the list ----------

  /** Row of the user with exactly this email. */
  row(email: string): Locator {
    return this.rows.filter({
      has: this.page.getByTestId(USERS_IDS.rowEmail).getByText(email, { exact: true }),
    });
  }

  rowById(id: string): Locator {
    return this.page.locator(`[data-testid="${USERS_IDS.row}"][data-user-id="${id}"]`);
  }

  rowAction(email: string, action: 'edit' | 'toggleStatus' | 'resetPassword' | 'delete'): Locator {
    return this.row(email).getByTestId(USERS_IDS[action]);
  }

  async visibleEmails(): Promise<string[]> {
    return (await this.rows.getByTestId(USERS_IDS.rowEmail).allInnerTexts()).map((e) => e.trim().toLowerCase());
  }

  async visibleNames(): Promise<string[]> {
    return (await this.rows.getByTestId(USERS_IDS.rowName).allInnerTexts()).map((n) => n.trim());
  }

  async countText(): Promise<string> {
    return (await this.count.innerText()).trim();
  }

  /** Number in the count label ("7 users" -> 7). */
  async countNumber(): Promise<number> {
    const text = await this.countText();
    const match = text.match(/^(\d+)\s+users?$/);
    expect(match, `count label "${text}" reads "<n> user(s)"`).not.toBeNull();
    return Number(match![1]);
  }

  /** Every visible row, read column by column. */
  async readRows(): Promise<UserRowView[]> {
    return this.rows.evaluateAll((rows) =>
      rows.map((tr) => {
        const cell = (i: number) => ((tr.children[i] as HTMLElement | undefined)?.innerText ?? '').trim();
        const text = (sel: string) => (tr.querySelector(`[data-testid="${sel}"]`)?.textContent ?? '').trim();
        const buttons = [...tr.querySelectorAll('button')] as HTMLButtonElement[];
        return {
          id: tr.getAttribute('data-user-id') ?? '',
          name: text('adm-user-name'),
          email: text('adm-user-email'),
          role: text('adm-user-role'),
          provider: text('adm-user-provider'),
          status: text('adm-user-status'),
          lastSignIn: cell(4),
          chats: text('adm-user-chats') || cell(5),
          actions: buttons.map((b) => (b.textContent ?? '').trim()),
          disabled: buttons.filter((b) => b.disabled).map((b) => (b.textContent ?? '').trim()),
        };
      }),
    );
  }

  /** Waits until the list shows exactly these emails (any order) and the count label agrees. */
  async expectEmails(expected: string[], message = 'list matches the expected users'): Promise<void> {
    const wanted = expected.map((e) => e.toLowerCase()).sort();
    await expect
      .poll(async () => (await this.visibleEmails()).sort(), { message, timeout: USERS_TIMEOUTS.ui })
      .toEqual(wanted);
    await expect(this.count, 'count label matches the rows').toHaveText(
      `${wanted.length} ${wanted.length === 1 ? 'user' : 'users'}`,
    );
  }

  // ---------- Search / filters ----------

  async searchFor(text: string): Promise<void> {
    await this.search.fill(text);
  }

  async clearSearch(): Promise<void> {
    await this.search.fill('');
  }

  async filterRole(label: 'All roles' | 'Admin' | 'User'): Promise<void> {
    await this.roleFilter.selectOption({ label });
  }

  async filterStatus(label: 'All statuses' | 'Active' | 'Suspended'): Promise<void> {
    await this.statusFilter.selectOption({ label });
  }

  /** Visible label of the selected option of a <select>. */
  async selectedLabel(select: Locator): Promise<string> {
    return select.evaluate((s: HTMLSelectElement) => (s.selectedOptions[0]?.textContent ?? '').trim());
  }

  async optionLabels(select: Locator): Promise<string[]> {
    return select.locator('option').allInnerTexts();
  }

  // ---------- Server writes ----------

  /**
   * Runs `action` and returns the first POST/PATCH/DELETE /api/users answer it caused,
   * or null when no request was made within `timeout` (e.g. blocked by validation).
   */
  async withUserWrite(action: () => Promise<void>, timeout = USERS_TIMEOUTS.server): Promise<Response | null> {
    const answer = this.page.waitForResponse(isUserWrite, { timeout }).catch(() => null);
    await action();
    return answer;
  }

  /** Counts every POST/PATCH/DELETE /api/users request the page makes from now on. */
  countUserWrites(): { requests: string[] } {
    const seen = { requests: [] as string[] };
    this.page.on('request', (r) => {
      if (/\/api\/users(\/|$)/.test(new URL(r.url()).pathname) && r.method() !== 'GET') {
        seen.requests.push(`${r.method()} ${new URL(r.url()).pathname}`);
      }
    });
    return seen;
  }

  // ---------- Add / Edit modal ----------

  async openAdd(): Promise<void> {
    await this.addButton.click();
    await expect(this.modal, 'Add user modal opens').toBeVisible();
  }

  async openEdit(email: string): Promise<void> {
    await this.rowAction(email, 'edit').click();
    await expect(this.modal, 'Edit user modal opens').toBeVisible();
  }

  async fillForm(values: UserFormValues): Promise<void> {
    if (values.name !== undefined) await this.nameInput.fill(values.name);
    if (values.email !== undefined) await this.emailInput.fill(values.email);
    if (values.role !== undefined) await this.roleSelect.selectOption({ label: values.role });
    if (values.password !== undefined) await this.passwordInput.fill(values.password);
  }

  /** Clicks Add user / Save changes; returns the server's answer, or null when none was sent. */
  async submit(timeout = USERS_TIMEOUTS.server): Promise<Response | null> {
    return this.withUserWrite(() => this.saveButton.click(), timeout);
  }

  /** Add user -> fill -> submit. Returns the server's answer (null when validation blocked it). */
  async addUser(values: UserFormValues, timeout = USERS_TIMEOUTS.server): Promise<Response | null> {
    await this.openAdd();
    await this.fillForm(values);
    return this.submit(timeout);
  }

  /** Add user and check that it was saved and listed. */
  async addUserOk(values: Required<Pick<UserFormValues, 'name' | 'email' | 'password'>> & UserFormValues): Promise<void> {
    const res = await this.addUser(values);
    expect(res, 'Add user sends a request').not.toBeNull();
    expect(res!.status(), `Add user ${values.email}: ${await res!.text()}`).toBeLessThan(300);
    await expect(this.modal, 'modal closes').toBeHidden({ timeout: USERS_TIMEOUTS.ui });
  }

  /** Visible, non-empty field errors in the modal. */
  async fieldErrors(): Promise<string[]> {
    const errors = this.modal.locator('[data-testid^="adm-error-user-"]').filter({ visible: true });
    return (await errors.allInnerTexts()).map((t) => t.trim()).filter(Boolean);
  }

  // ---------- Row actions ----------

  /** Suspend / Activate (no confirmation). Returns the server's answer. */
  async toggleStatus(email: string): Promise<Response | null> {
    return this.withUserWrite(() => this.rowAction(email, 'toggleStatus').click());
  }

  /** Reset password -> confirm. Returns the temporary password shown in the toast. */
  async resetPassword(email: string): Promise<string> {
    const res = await this.withUserWrite(async () => {
      await this.rowAction(email, 'resetPassword').click();
      await expect(this.confirmModal, 'reset confirmation is shown').toBeVisible();
      await this.confirmButton.click();
    });
    expect(res?.status(), `reset password for ${email}`).toBeLessThan(300);
    const toast = this.toast(USERS_TEXT.tempPassword);
    await expect(toast, 'temporary password is shown').toBeVisible({ timeout: USERS_TIMEOUTS.ui });
    const temporary = (await toast.innerText()).split(':').pop()!.replace('✕', '').trim();
    expect(temporary, 'temporary password is not empty').not.toBe('');
    return temporary;
  }

  /** Delete -> confirm "Delete user". Returns the server's answer. */
  async deleteUser(email: string): Promise<Response | null> {
    return this.withUserWrite(async () => {
      await this.rowAction(email, 'delete').click();
      await expect(this.confirmModal, 'delete confirmation is shown').toBeVisible();
      await this.confirmButton.click();
    });
  }

  // ---------- Feedback ----------

  toast(text: RegExp | string): Locator {
    return this.toasts.getByText(text).last();
  }

  async toastText(): Promise<string> {
    return (await this.toasts.innerText().catch(() => '')).trim();
  }
}
