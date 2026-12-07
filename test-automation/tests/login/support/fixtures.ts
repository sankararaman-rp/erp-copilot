import { test as base, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { DashboardPage } from './dashboard.page';
import { LoginPage } from './login.page';

export const test = base.extend<{ loginPage: LoginPage; dashboard: DashboardPage }>({
  loginPage: async ({ page }, use) => {
    await use(new LoginPage(page));
  },
  dashboard: async ({ page }, use) => {
    await use(new DashboardPage(page));
  },
});

export { expect };

/** Fresh browser context (no cookies / storage) that still uses the configured baseURL. */
export async function newCleanPage(browser: Browser): Promise<Page> {
  const context = await browser.newContext({ baseURL: test.info().project.use.baseURL });
  return context.newPage();
}

/**
 * Simulates closing and reopening the browser: only persistent cookies (with an
 * expiry date) and localStorage survive; session cookies and sessionStorage are lost.
 * Close the returned page's context when done.
 */
export async function reopenBrowser(browser: Browser, context: BrowserContext): Promise<Page> {
  const state = await context.storageState();
  const persistentState = { ...state, cookies: state.cookies.filter((cookie) => cookie.expires > 0) };
  const reopened = await browser.newContext({
    baseURL: test.info().project.use.baseURL,
    storageState: persistentState,
  });
  return reopened.newPage();
}

/** Adds a note to the HTML report (used for "log as observation" outcomes). */
export function observe(description: string): void {
  test.info().annotations.push({ type: 'observation', description });
}
