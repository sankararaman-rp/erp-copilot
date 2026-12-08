import { expect, type Locator, type Page } from '@playwright/test';
import { TEXT } from '../../login/support/config';
import { adminSession, type SignedIn } from './admin-api';
import { gotoAdminPage, trackAdminLoads } from './admin-navigation';
import {
  DASH_IDS,
  DASH_PATHS,
  DASH_TIMEOUTS,
  STORAGE,
  TILES,
  TILE_NAMES,
  type SignalKey,
  type TileName,
} from './dashboard-config';

/** One row of the Recent activity panel. */
export interface ActivityEntry {
  /** Badge: login, logout, login_blocked, ... */
  action: string;
  /** e.g. "Signed in with Email" */
  detail: string;
  /** Email shown before the "·" */
  actor: string;
  /** Relative time: "Just now", "3 min ago", ... */
  ago: string;
}

/**
 * Puts a signed-in session into this tab's localStorage before the app starts, so the
 * page opens signed in without going through the login form. Done once per tab, so a
 * later Log out / reload in the same tab is not undone.
 */
export async function seedSession(page: Page, session: SignedIn): Promise<void> {
  const origin = new URL(process.env.BASE_URL!).origin;
  const value = JSON.stringify({
    userId: session.user.id,
    email: session.user.email,
    token: session.token,
    remember: true,
    provider: 'Email',
    at: Date.now(),
  });
  await page.addInitScript(
    ({ key, value, origin }) => {
      if (location.origin !== origin || sessionStorage.getItem('pw-session-seeded')) return;
      sessionStorage.setItem('pw-session-seeded', '1');
      localStorage.setItem(key, value);
    },
    { key: STORAGE.session, value, origin },
  );
}

/** Admin console > Dashboard (#admin). */
export class AdminDashboardPage {
  readonly layout: Locator;
  readonly nav: Locator;
  readonly navDashboard: Locator;
  readonly pageTitle: Locator;
  readonly stats: Locator;
  readonly aiDashboard: Locator;
  readonly briefingButton: Locator;
  readonly signalCards: Locator;
  readonly recentActivity: Locator;
  readonly adminName: Locator;
  readonly roleBadge: Locator;
  readonly logoutButton: Locator;
  readonly themeButton: Locator;
  readonly toasts: Locator;
  /** "Some dashboard data couldn’t be loaded" banner and its Retry button. */
  readonly loadError: Locator;
  readonly retryLoad: Locator;

  constructor(readonly page: Page) {
    this.layout = page.getByTestId(DASH_IDS.layout);
    this.nav = page.getByTestId(DASH_IDS.nav);
    this.navDashboard = page.getByTestId(DASH_IDS.navDashboard);
    this.pageTitle = page.getByTestId(DASH_IDS.layout).getByTestId(DASH_IDS.pageTitle);
    this.stats = page.getByTestId(DASH_IDS.stats);
    this.aiDashboard = page.getByTestId(DASH_IDS.aiDashboard);
    this.briefingButton = page.getByTestId(DASH_IDS.briefingButton);
    this.signalCards = page.getByTestId(DASH_IDS.signalCard);
    this.recentActivity = page.getByTestId(DASH_IDS.recentActivity);
    this.adminName = this.nav.getByTestId(DASH_IDS.adminName);
    this.roleBadge = this.nav.getByTestId(DASH_IDS.roleBadge);
    this.logoutButton = page.getByTestId(DASH_IDS.logout);
    this.themeButton = page.getByTestId(DASH_IDS.theme);
    this.toasts = page.getByTestId(DASH_IDS.toasts);
    this.loadError = page.getByTestId(DASH_IDS.loadError);
    this.retryLoad = page.getByTestId(DASH_IDS.retryLoad);
    trackAdminLoads(page);
  }

  tile(name: TileName): Locator {
    return this.page.getByTestId(TILES[name]);
  }

  /** Text under a tile's number, e.g. "Users (2 admin)". */
  tileLabel(name: TileName): Locator {
    return this.tile(name).locator('xpath=following-sibling::span[1]');
  }

  signal(key: SignalKey): Locator {
    return this.page.locator(`[data-testid="${DASH_IDS.signalCard}"][data-signal="${key}"]`);
  }

  signalCount(key: SignalKey): Locator {
    return this.signal(key).locator('.ai-signal-count');
  }

  /** Signs in through the API (no login form) and opens the dashboard. */
  async openAsAdmin(): Promise<SignedIn> {
    const session = await adminSession();
    await seedSession(this.page, session);
    await this.goto();
    return session;
  }

  async goto(): Promise<void> {
    await gotoAdminPage(this.page, DASH_PATHS.dashboard);
    await this.waitReady();
  }

  /** Waits until the tiles are shown and the company database has loaded. */
  async waitReady(timeout = DASH_TIMEOUTS.ready): Promise<void> {
    await expect(this.stats, 'admin dashboard tiles are shown').toBeVisible({ timeout });
    await expect(this.page.getByText(TEXT.loadingDatabase).filter({ visible: true })).toHaveCount(0, { timeout });
  }

  /** Browser refresh (F5): users, audit log and ERP data are loaded again. */
  async reload(): Promise<void> {
    await this.page.reload();
    await this.waitReady();
  }

  /** Opens another admin page and comes back, so the app re-reads users and audit log (no page load). */
  async revisit(): Promise<void> {
    await gotoAdminPage(this.page, DASH_PATHS.users);
    await expect(this.page.getByTestId(DASH_IDS.userTable)).toBeVisible({ timeout: DASH_TIMEOUTS.ready });
    await gotoAdminPage(this.page, DASH_PATHS.dashboard); // waits for the audit log to load again
    await this.waitReady();
  }

  /** Number shown in a tile ("12,450" -> 12450). Fails on blank / NaN / undefined. */
  async tileNumber(name: TileName): Promise<number> {
    return parseCount(await this.tile(name).innerText(), `"${name}" tile`);
  }

  async allTileNumbers(): Promise<Record<TileName, number>> {
    const values = {} as Record<TileName, number>;
    for (const name of TILE_NAMES) values[name] = await this.tileNumber(name);
    return values;
  }

  /** "Users (2 admin)" -> 2 */
  async adminCountInLabel(): Promise<number> {
    const label = (await this.tileLabel('users').innerText()).trim();
    const match = label.match(/\((\d+) admins?\)/i);
    expect(match, `Users tile label "${label}" shows the admin count`).not.toBeNull();
    return Number(match![1]);
  }

  async signalNumber(key: SignalKey): Promise<number> {
    return parseCount(await this.signalCount(key).innerText(), `"${key}" card`);
  }

  /** The prompt a card / the briefing button puts into the chat. */
  async promptOf(button: Locator): Promise<string> {
    return (await button.getAttribute('data-value')) ?? '';
  }

  /** Rows of the Recent activity panel, newest first. */
  async recentEntries(): Promise<ActivityEntry[]> {
    return this.recentActivity.evaluate((panel) =>
      [...panel.children]
        .filter((row) => row.querySelector('.pill'))
        .map((row) => {
          const wrap = row.querySelector('.wrap');
          const small = wrap?.querySelector('small');
          const meta = (small?.textContent ?? '').trim();
          const detail = wrap
            ? [...wrap.childNodes]
                .filter((n) => n !== small)
                .map((n) => n.textContent ?? '')
                .join('')
                .trim()
            : '';
          const cut = meta.lastIndexOf(' · ');
          return {
            action: (row.querySelector('.pill')?.textContent ?? '').trim(),
            detail,
            actor: (cut >= 0 ? meta.slice(0, cut) : meta).trim(),
            ago: (cut >= 0 ? meta.slice(cut + 3) : '').trim(),
          };
        }),
    );
  }

  /** Text of the visible toasts (errors, confirmations). */
  async toastText(): Promise<string> {
    return (await this.toasts.innerText().catch(() => '')).trim();
  }
}

/** "12,450" -> 12450; fails with a clear message when the text is not a plain count. */
export function parseCount(text: string, what: string): number {
  const value = text.trim();
  expect(value, `${what} shows a whole number (not blank, NaN or undefined)`).toMatch(/^(\d{1,3}(,\d{3})+|\d+)$/);
  return Number(value.replace(/,/g, ''));
}
