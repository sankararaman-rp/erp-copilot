import type { Page, Request } from '@playwright/test';
import { DASH_TIMEOUTS } from './dashboard-config';

/**
 * Moving between admin pages (#admin, #admin-users, ...) makes the app reload users and the
 * audit log, EXCEPT within 5 s of the previous load (app: "Sign-in has just loaded everything;
 * don't fetch it a second time"). The app also reloads them by itself after a user is saved
 * (suspend, role change, ...). A test that opens an admin page inside that window would read
 * the old list, and no reload would come. gotoAdminPage() waits until no load is running and
 * the window has passed, then waits for the reload, so every admin page shows current data.
 */
const APP_SKIP_WINDOW_MS = 5_000;
/** Margin for the time between the last response and the app noting the load as done. */
const MARGIN_MS = 1_000;
/** How long to wait for the reload before falling back to a full page reload. */
const RELOAD_WAIT_MS = 15_000;

interface LoadState {
  /** When the last users / audit-log request finished. */
  lastDone: number;
  /** Users / audit-log requests still running. */
  running: Set<Request>;
}
const states = new WeakMap<Page, LoadState>();

const isAdminLoad = (request: Request) =>
  request.method() === 'GET' && /\/api\/(admin\/audit|users)$/.test(new URL(request.url()).pathname);

/** Follows the app's users / audit-log loads in this page. */
export function trackAdminLoads(page: Page): void {
  if (states.has(page)) return;
  const state: LoadState = { lastDone: 0, running: new Set() };
  states.set(page, state);
  const done = (request: Request) => {
    if (!state.running.delete(request)) return;
    state.lastDone = Date.now();
  };
  page.on('request', (request) => {
    if (isAdminLoad(request)) state.running.add(request);
  });
  page.on('requestfinished', done);
  page.on('requestfailed', done);
}

/** Waits until no users / audit-log load is running and the app's 5 s window has passed. */
async function waitOutSkipWindow(page: Page, state: LoadState): Promise<void> {
  const deadline = Date.now() + DASH_TIMEOUTS.ready;
  while (Date.now() < deadline) {
    if (state.running.size > 0) {
      await page.waitForTimeout(250);
      continue;
    }
    const wait = APP_SKIP_WINDOW_MS + MARGIN_MS - (Date.now() - state.lastDone);
    if (wait <= 0) return;
    await page.waitForTimeout(wait); // a load that runs meanwhile is caught by the next turn
  }
}

/**
 * Opens an admin page. When it is a move inside the app (hash change), makes sure the app
 * reloads users and the audit log, and waits for that reload.
 */
export async function gotoAdminPage(page: Page, path: string): Promise<void> {
  trackAdminLoads(page);
  const state = states.get(page)!;
  const target = new URL(path, process.env.BASE_URL!);
  const current = page.url();
  const insideApp = current.startsWith(target.origin);
  const reloadsAdminData = insideApp && new URL(current).hash !== target.hash && target.hash.startsWith('#admin');

  if (!reloadsAdminData) {
    await page.goto(path);
    return;
  }
  await waitOutSkipWindow(page, state);

  const reloaded = page
    .waitForResponse((r) => isAdminLoad(r.request()) && r.url().includes('/api/admin/audit'), { timeout: RELOAD_WAIT_MS })
    .catch(() => null);
  await page.goto(path);
  if (!(await reloaded)) {
    // The app did not reload (should not happen after the wait above): a full page load always does.
    await page.reload();
  }
}
