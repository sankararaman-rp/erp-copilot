import { expect, type Locator, type Page } from '@playwright/test';
import { gotoAdminPage, trackAdminLoads } from './admin-navigation';
import { DASH_IDS, DASH_PATHS, DASH_TIMEOUTS } from './dashboard-config';

/** A table read as one object per row, keyed by column header. */
export type TableRow = Record<string, string>;

async function readTable(table: Locator): Promise<TableRow[]> {
  return table.evaluate((t) => {
    const heads = [...t.querySelectorAll('thead th')].map((th) => (th.textContent ?? '').trim());
    return [...t.querySelectorAll('tbody tr')].map((tr) =>
      Object.fromEntries([...tr.children].map((td, i) => [heads[i] || `col${i}`, (td as HTMLElement).innerText.trim()])),
    );
  });
}

const firstNumber = (text: string, what: string) => {
  const match = text.match(/\d[\d,]*/);
  expect(match, `${what} shows a number ("${text}")`).not.toBeNull();
  return Number(match![0].replace(/,/g, ''));
};

/**
 * The other admin console pages the dashboard numbers are compared with:
 * Users, Agents, ERP Data and Audit log.
 */
export class AdminPages {
  constructor(readonly page: Page) {
    trackAdminLoads(page);
  }

  private async open(path: string, ready: string): Promise<void> {
    await gotoAdminPage(this.page, path); // waits for fresh users / audit log
    await expect(this.page.getByTestId(ready).first()).toBeVisible({ timeout: DASH_TIMEOUTS.ready });
  }

  // ---------- Users ----------

  async openUsers(): Promise<void> {
    await this.open(DASH_PATHS.users, DASH_IDS.userTable);
  }

  /** "7 users" on the Users page, optionally after choosing a role / status filter. */
  async userCount(filter: { role?: 'Admin' | 'User'; status?: 'Active' | 'Suspended' } = {}): Promise<number> {
    await this.openUsers();
    await this.page.getByTestId(DASH_IDS.roleFilter).selectOption({ label: filter.role ?? 'All roles' });
    await this.page.getByTestId(DASH_IDS.statusFilter).selectOption({ label: filter.status ?? 'All statuses' });
    const count = this.page.getByTestId(DASH_IDS.userCount);
    const rows = this.page.getByTestId(DASH_IDS.userRow);
    // Wait until the list matches the filter (count text and rows agree).
    await expect
      .poll(async () => firstNumber(await count.innerText(), 'user count') === (await rows.count()) || (await rows.count()) >= 25, {
        timeout: 15_000,
      })
      .toBe(true);
    return firstNumber(await count.innerText(), 'user count');
  }

  async usersTable(): Promise<TableRow[]> {
    await this.openUsers();
    return readTable(this.page.getByTestId(DASH_IDS.userTable));
  }

  userRow(email: string): Locator {
    return this.page.getByTestId(DASH_IDS.userRow).filter({ hasText: email });
  }

  /** Suspend / Activate button in the user's row; waits for the server to save it. */
  async toggleUserStatus(email: string): Promise<void> {
    await this.openUsers();
    const saved = this.page.waitForResponse(
      (r) => r.url().includes('/api/users/') && r.request().method() === 'PATCH',
      { timeout: DASH_TIMEOUTS.ready },
    );
    await this.userRow(email).getByTestId(DASH_IDS.toggleStatus).click();
    expect((await saved).status(), 'status change saved').toBeLessThan(300);
  }

  /** Edit user -> Role -> Save. */
  async setUserRole(email: string, role: 'Admin' | 'User'): Promise<void> {
    await this.openUsers();
    await this.userRow(email).getByTestId(DASH_IDS.editUser).click();
    await this.page.getByTestId(DASH_IDS.userRoleSelect).selectOption({ label: role });
    const saved = this.page.waitForResponse(
      (r) => r.url().includes('/api/users/') && r.request().method() === 'PATCH',
      { timeout: DASH_TIMEOUTS.ready },
    );
    await this.page.getByTestId(DASH_IDS.saveUser).click();
    expect((await saved).status(), 'role change saved').toBeLessThan(300);
  }

  // ---------- Agents ----------

  async agentsTable(): Promise<TableRow[]> {
    await this.open(DASH_PATHS.agents, DASH_IDS.agentTable);
    return readTable(this.page.getByTestId(DASH_IDS.agentTable));
  }

  // ---------- ERP Data ----------

  /** Record count on an ERP Data collection card, e.g. "Companies" -> 30. */
  async collectionCount(title: string): Promise<number> {
    await this.open(DASH_PATHS.erpData, DASH_IDS.collectionCard);
    const card = this.page
      .getByTestId(DASH_IDS.collectionCard)
      .filter({ has: this.page.getByText(title, { exact: true }) })
      .first();
    const lines = (await card.innerText()).split('\n').map((l) => l.trim());
    const numberLine = lines.find((l) => /^\d[\d,]*$/.test(l)) ?? '';
    return firstNumber(numberLine, `ERP Data "${title}" card`);
  }

  // ---------- Audit log ----------

  async auditRows(limit = 10): Promise<TableRow[]> {
    await this.open(DASH_PATHS.audit, DASH_IDS.auditTable);
    return (await readTable(this.page.getByTestId(DASH_IDS.auditTable))).slice(0, limit);
  }
}
