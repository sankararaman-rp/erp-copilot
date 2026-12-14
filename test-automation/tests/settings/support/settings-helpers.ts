import { expect, test, type Browser, type Page } from '@playwright/test';
import { getAudit, getUsers, rawRequest } from '../../dashboard/support/admin-api';
import { USER } from '../../login/support/test-data';
import { exportFrom, type ExportedFile } from '../../admin-common/support/exports';
import { openAppAs, observe } from '../../admin-common/support/fixtures';
import { adminRequest, getPolicy, serverCounts } from '../../admin-common/support/panels-api';
import { COLLECTIONS, PANEL_TEXT, PANEL_TIMEOUTS, type Policy } from '../../admin-common/support/panels-config';
import { Workspace, type SettingsPage } from '../../admin-common/support/panels.page';

/** Helpers shared by the Settings specs (tests/settings/<category>/). */

/** Does the server offer Nova Live (GET /api/ai/status)? When not, Live is "Not available in this view" for everyone. */
export async function serverAiEnabled(): Promise<boolean> {
  const res = await adminRequest('GET', '/api/ai/status');
  if (res.status() !== 200) return false;
  const body = await res.json().catch(() => ({}));
  return !!body.enabled;
}

/** Opens the normal user's workspace in its own browser context. Close it with page.context().close(). */
export async function openUserWorkspace(browser: Browser, path?: string): Promise<{ page: Page; ws: Workspace; token: string }> {
  const { page, session } = await openAppAs(browser, USER, path);
  return { page, ws: new Workspace(page), token: session.token };
}

/** Clicks "Export current data as SQL" and returns the file (download or clipboard). */
export async function exportSql(page: Page, settings: SettingsPage): Promise<ExportedFile> {
  // js/app.js: `if (DB) saveFile(...)` - a click before the ERP snapshot has loaded does nothing at all,
  // so click again (up to 4 times, 15 s apart) until the export arrives.
  let file: ExportedFile | undefined;
  for (let attempt = 1; !file; attempt++) {
    try {
      file = await exportFrom(page, () => settings.exportSql.click(), attempt < 4 ? 15_000 : PANEL_TIMEOUTS.server);
    } catch (error) {
      if (attempt >= 4) throw error;
      observe(`Export current data as SQL did nothing on click ${attempt} (ERP data still loading?); clicked again.`);
    }
  }
  if (file.via === 'clipboard') observe('No download capability outside claude.ai: the SQL export was copied to the clipboard (checked from there).');
  return file;
}

/** Restore sample ERP data through the page: Restore -> confirm -> waits for the server and the toast. */
export async function restoreViaUi(settings: SettingsPage): Promise<void> {
  await settings.restoreDb.click();
  await expect(settings.confirmModal, 'restore confirmation').toBeVisible({ timeout: PANEL_TIMEOUTS.ui });
  const answer = settings.waitForApi('/api/admin/restore-db', 'POST');
  await settings.confirmButton.click();
  expect((await answer).status(), 'restore accepted').toBeLessThan(300);
  await expect(settings.toast(PANEL_TEXT.restored), 'success message').toBeVisible({ timeout: PANEL_TIMEOUTS.server });
}

/** Baseline counts of the 11 ERP collections. */
export const BASELINE_COUNTS = Object.fromEntries(COLLECTIONS.map((c) => [c.table, c.baseline])) as Record<string, number>;

/** Everything outside the ERP data that Restore must not touch. */
export interface NonErpState {
  users: number;
  policy: Policy;
  auditIds: string[];
}

export async function nonErpState(): Promise<NonErpState> {
  return { users: (await getUsers()).length, policy: await getPolicy(), auditIds: (await getAudit()).map((a) => a.id) };
}

/** ERP counts differ from the baseline? (lists the differences) */
export async function countsVsBaseline(): Promise<string[]> {
  const counts = await serverCounts();
  return COLLECTIONS.filter((c) => counts[c.table] !== c.baseline).map((c) => `${c.table}: ${counts[c.table]} (baseline ${c.baseline})`);
}

/**
 * Sends `method path` with `token` to each candidate path; every answer must refuse (no 2xx).
 * Used for features that have no server endpoint (uploads, agents live in the browser).
 */
export async function expectNoAcceptingEndpoint(
  token: string | undefined,
  candidates: { method: string; path: string; data?: unknown }[],
  what: string,
): Promise<void> {
  for (const c of candidates) {
    const res = await rawRequest(c.method, c.path, token, c.data);
    const body = await res.text();
    test.info().annotations.push({ type: 'response', description: `${what}: ${c.method} ${c.path} -> ${res.status()} ${body.slice(0, 100)}` });
    expect(res.status(), `${what}: ${c.method} ${c.path} is refused`).toBeGreaterThanOrEqual(400);
  }
}

/**
 * Gives the signed-in user an agent of their own in this browser (agents live in localStorage), so
 * the Knowledge page has an agent to upload to. Copies the first seed agent; reloads the page.
 */
export async function giveUserAgent(page: Page, userId: string, name = 'PW User Agent'): Promise<string> {
  const id = await page.evaluate(
    ({ userId, name }) => {
      const state = JSON.parse(localStorage.getItem('erp-copilot-v2') || '{}');
      const base = (state.agents || [])[0] || {};
      // The agent route only accepts [a-z0-9] ids (js/app.js: /^agent-([a-z0-9]+)/), so no hyphens.
      const agent = { ...base, id: 'apwuseragent', name, client: 'PW Client', ownerId: userId, pinned: false, createdAt: Date.now() };
      state.agents = [...(state.agents || []).filter((a: { id: string }) => a.id !== agent.id), agent];
      localStorage.setItem('erp-copilot-v2', JSON.stringify(state));
      return agent.id;
    },
    { userId, name },
  );
  await page.reload();
  await expect(page.locator('#app, body').first()).not.toBeEmpty({ timeout: PANEL_TIMEOUTS.ready });
  return id;
}

/** Reads the browser workspace (localStorage erp-copilot-v2) of a page. */
export async function workspaceState(page: Page): Promise<{ agents: { id: string; name: string; ownerId?: string }[]; docs: { id: string; name: string; agentId: string }[] }> {
  return page.evaluate(() => JSON.parse(localStorage.getItem('erp-copilot-v2') || '{"agents":[],"docs":[]}'));
}
