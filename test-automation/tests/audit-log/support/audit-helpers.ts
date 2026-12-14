import { expect, type Page } from '@playwright/test';
import { adminSession } from '../../dashboard/support/admin-api';
import { getAudit, postAuditEvent, type AuditEntry } from '../../admin-common/support/panels-api';

/**
 * Helpers for the Audit log specs only (tests/audit-log). Shared helpers live in
 * tests/admin-common/support.
 *
 * What the page does with the events (js/app.js), so the tests can compute what it should show:
 *   - search: trimmed, lower-cased "includes" on `${actor} ${detail}`
 *   - action filter: exact action, "all" = every action; options = sorted distinct actions
 *   - the table draws every matching event of the loaded list (the page keeps the latest 500); the
 *     count label counts the same list. Earlier app builds drew only the first 200 rows.
 *   - Time cell: toLocaleString(<browser locale>, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
 */

export type { AuditEntry };

/** Rows the table draws at most: the page keeps the latest 500 events (js/app.js: state.audit.length = 500). */
export const TABLE_ROW_CAP = 500;

/** Events the page should list for a search / action filter, in order. */
export function expectedEvents(events: AuditEntry[], filter: { q?: string; action?: string } = {}): AuditEntry[] {
  const q = (filter.q ?? '').trim().toLowerCase();
  const action = filter.action ?? 'all';
  return events.filter(
    (a) => (action === 'all' || a.action === action) && (!q || `${a.actor} ${a.detail}`.toLowerCase().includes(q)),
  );
}

/** Normalises the spaces browsers / Node put in dates (narrow no-break space before AM/PM). */
export const normSpaces = (text: string) => text.replace(/[  ]/g, ' ').replace(/\s+/g, ' ').trim();

/** The Time cell the app should draw for `ts` in `timeZone` (browser locale en-US). */
export function appTime(ts: number, timeZone: string, locale = 'en-US'): string {
  return normSpaces(
    new Date(ts).toLocaleString(locale, { timeZone, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }),
  );
}

/** "Dec 14, 5:47 PM" (en-US) or "14 Dec, 5:47 pm" (en-GB / en-IN) - optionally with a year. */
export const TIME_FORMAT =
  /^(?:[A-Z][a-z]{2} \d{1,2}|\d{1,2} [A-Z][a-z]{2})(?:,? \d{4})?,? \d{1,2}:\d{2}(?: ?[AaPp]\.?[Mm]\.?)?$/;

/** Format family of a Time cell: which parts it has, to check every row uses the same format. */
export function timeShape(text: string): string {
  return normSpaces(text)
    .replace(/[A-Z][a-z]{2}/g, 'Mon')
    .replace(/\d{4}/g, 'YYYY')
    .replace(/\d{1,2}/g, 'n')
    .replace(/[AaPp]\.?[Mm]\.?/g, 'ampm');
}

/** Lower-cased "action detail" of an event, for matching action names the server may choose. */
export const eventText = (a: AuditEntry) => `${a.action} ${a.detail}`.toLowerCase();

/** Admin token (cached session, re-signed when it stopped working). */
export async function adminToken(): Promise<string> {
  return (await adminSession()).token;
}

/**
 * Records "agent deleted" the way the app does when an admin deletes an agent
 * (POST /api/auth/event { action: 'agent_deleted', detail: <agent name> }). Agents live in the
 * browser, so this is the only part of an agent deletion that reaches the server.
 */
export async function reportAgentDeleted(name: string): Promise<void> {
  const res = await postAuditEvent(await adminToken(), 'agent_deleted', name);
  expect(res.status(), `agent_deleted event for "${name.slice(0, 40)}": ${await res.text()}`).toBeLessThan(300);
}

/** Waits until the server lists an agent_deleted event with exactly this detail; returns it. */
export async function auditedAgentDeletion(name: string): Promise<AuditEntry> {
  let found: AuditEntry | undefined;
  await expect
    .poll(async () => {
      found = (await getAudit()).find((a) => a.action === 'agent_deleted' && a.detail === name);
      return !!found;
    }, { message: `agent_deleted "${name.slice(0, 40)}" in the audit log`, timeout: 30_000 })
    .toBe(true);
  return found!;
}

/** A made-up event for page.route() mocks. */
export function fakeEvent(n: number, fields: Partial<AuditEntry> = {}): AuditEntry {
  return {
    id: `pw-ev-${n}`,
    ts: Date.now() - n * 60_000,
    actor: 'admin@erpcopilot.app',
    role: 'admin',
    action: 'login',
    detail: 'Signed in with Email',
    ...fields,
  };
}

/**
 * Answers GET /api/admin/audit in this page with `events` (to show the UI states the live log
 * can't be put into: empty, old years, very long details). Install BEFORE the page loads.
 */
export async function mockAudit(page: Page, events: AuditEntry[]): Promise<void> {
  await page.route('**/api/admin/audit', async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ audit: events }) });
  });
}

/** Things that must never be in an audit detail or the CSV (hashes, tokens, keys, "password: x"). */
export const SECRET_IN_AUDIT =
  /\$2[aby]\$\d\d\$|bearer\s+\S{20,}|sk-ant-|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}|api[_-]?key\s*[:=]|password\s*[:=]\s*\S+|temporary password\s*[:=]?\s*\S{6,}/i;

/** True for a CSV cell that a spreadsheet would run as a formula. */
export const isLiveFormula = (cell: string) => /^[=+\-@\t\r]/.test(cell);
