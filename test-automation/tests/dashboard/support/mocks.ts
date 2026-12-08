import type { Page, Request } from '@playwright/test';
import type { AuditEntry, Tables } from './admin-api';
import { STORAGE } from './dashboard-config';

/**
 * Network-level test doubles. They change what ONE browser page receives, so data-state
 * cases (empty modules, huge numbers, HTML payloads, no signals...) are tested without
 * touching the shared ERP database or audit log.
 */

/**
 * Serves the real ERP snapshot to this page after `mutate` has changed its tables.
 * The app caches the snapshot with an ETag (DASH-08 fix): a reload sends If-None-Match and an
 * unchanged snapshot comes back as 304 with no body. So the real snapshot is fetched without
 * the cache headers (always a full 200), and the changed copy is served with "no-store" and
 * no ETag, so the browser never keeps it and later unmocked loads get the real data.
 */
export async function mockSnapshot(page: Page, mutate: (tables: Tables) => void): Promise<void> {
  await page.route('**/api/data/snapshot', async (route) => {
    const headers = { ...route.request().headers() };
    delete headers['if-none-match'];
    delete headers['if-modified-since'];
    const response = await route.fetch({ headers });
    const body = await response.json();
    mutate(body.tables);
    const { etag: _etag, 'cache-control': _cache, 'content-length': _length, ...rest } = response.headers();
    await route.fulfill({ status: 200, headers: { ...rest, 'cache-control': 'no-store' }, json: body });
  });
}

/** Serves the audit log returned by `make(realEntries)` to this page. */
export async function mockAudit(page: Page, make: (real: AuditEntry[]) => AuditEntry[]): Promise<void> {
  await page.route('**/api/admin/audit', async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    await route.fulfill({ response, json: { ...body, audit: make(body.audit) } });
  });
}

let fakeId = 0;
/** Builds an audit entry `ageMs` old (relative to when the mock answers). */
export function auditEntry(fields: Partial<AuditEntry> & { ageMs?: number }): AuditEntry {
  const { ageMs = 0, ...rest } = fields;
  return {
    id: `pw-fake-${++fakeId}`,
    ts: Date.now() - ageMs,
    actor: 'pw.fake@example.com',
    role: 'user',
    action: 'login',
    detail: 'Signed in with Email',
    ...rest,
  };
}

export type AiFault = 'server-error' | 'rate-limit' | 'slow';

/** Fake secrets put in mocked error bodies: none of them may reach the UI (TC-044). */
export const FAKE_SECRETS = {
  apiKey: 'sk-pw-fake-key-0123456789abcdef',
  stack: 'Error: upstream failed\n    at callProvider (/srv/app/server.js:120:15)',
};

/**
 * Makes the AI provider endpoint (/api/ai/complete) fail for this page.
 * Returns a live counter of the AI requests the page made.
 */
export async function failAi(page: Page, fault: AiFault, slowMs = 60_000): Promise<{ calls: number }> {
  const counter = { calls: 0 };
  await page.route('**/api/ai/complete', async (route) => {
    counter.calls += 1;
    if (fault === 'server-error') {
      await route.fulfill({
        status: 500,
        json: { error: 'upstream_error', message: `Provider failed (key ${FAKE_SECRETS.apiKey})`, stack: FAKE_SECRETS.stack },
      });
    } else if (fault === 'rate-limit') {
      await route.fulfill({
        status: 429,
        headers: { 'Retry-After': '30' },
        json: { error: 'rate_limited', message: 'Rate limit reached for model. Try again in 30s.' },
      });
    } else {
      await new Promise((resolve) => setTimeout(resolve, slowMs));
      await route.abort('timedout').catch(() => {});
    }
  });
  return counter;
}

/** Counts requests whose URL matches `pattern` from now on. */
export function countRequests(page: Page, pattern: RegExp): { calls: number; urls: string[] } {
  const counter = { calls: 0, urls: [] as string[] };
  page.on('request', (request: Request) => {
    if (pattern.test(request.url())) {
      counter.calls += 1;
      counter.urls.push(`${request.method()} ${request.url()}`);
    }
  });
  return counter;
}

/** Changes the browser workspace state (agents, docs, chats, settings) and reloads the page. */
export async function editWorkspace(page: Page, edit: string): Promise<void> {
  await page.evaluate(
    ([key, code]) => {
      const state = JSON.parse(localStorage.getItem(key) || '{}');
      // eslint-disable-next-line no-new-func
      new Function('state', code)(state);
      localStorage.setItem(key, JSON.stringify(state));
    },
    [STORAGE.workspace, edit],
  );
  await page.reload();
}

/** Makes chat use Nova Live (the server AI) instead of Nova Local; reloads the page. */
export async function useNovaLive(page: Page): Promise<void> {
  await editWorkspace(page, "state.settings = Object.assign({}, state.settings, { defaultModel: 'live' });");
}

/** Reads the workspace state the Agents / Documents / Chats tiles are counted from. */
export async function workspaceCounts(page: Page): Promise<{ agents: number; docs: number; chats: number }> {
  return page.evaluate((key) => {
    const state = JSON.parse(localStorage.getItem(key) || '{}');
    return { agents: state.agents?.length ?? 0, docs: state.docs?.length ?? 0, chats: state.chats?.length ?? 0 };
  }, STORAGE.workspace);
}
