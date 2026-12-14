import { test, expect, observe, openAppAs } from '../../admin-common/support/fixtures';
import { adminSession, apiLogin } from '../../dashboard/support/admin-api';
import { ADMIN, USER, UNREGISTERED_EMAIL, WRONG_PASSWORD } from '../../login/support/test-data';
import {
  adminRequest,
  auditMark,
  auditSince,
  waitForAudit,
  type AuditEntry,
} from '../../admin-common/support/panels-api';
import { PANEL_PATHS, PANEL_TEXT, PANEL_TIMEOUTS, POLICY_KEYS, POLICY_LABELS, SKIP_ERP_RESTORE } from '../../admin-common/support/panels-config';
import { exportFrom } from '../../admin-common/support/exports';
import { AdminAgentsPage, AgentDetailPage, AgentsListPage, textFile } from '../../agents/support/agents.page';
import { addAgents, makeAgent } from '../../agents/support/workspace';
import { patchUser, resetPasswordApi, TEST_PASSWORD } from '../../users/support/users-api';
import { eventText } from '../support/audit-helpers';

/**
 * Audit log > Event logging (TC-AUD-016 - 027): each action must add an event with the right actor.
 * Sign-ins are made through the API (POST /api/auth/login, the same request as the login form) to stay
 * clear of the sign-in rate limit; every check reads the server list (GET /api/admin/audit) and the page.
 */

const sameEmail = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

test.describe('Audit log - Event logging', () => {
  test('TC-AUD-016 - Admin login is logged', async ({ auditLog }) => {
    const mark = await auditMark();
    // 1. Log in as admin
    expect((await apiLogin(ADMIN)).status()).toBe(200);
    const event = await waitForAudit(mark, (a) => a.action === 'login' && sameEmail(a.actor, ADMIN.email), 'admin login');
    expect(event.detail).toBe('Signed in with Email');

    // 2. Open Audit log
    await auditLog.open();
    const top = (await auditLog.readRows()).find((r) => r.action === 'login' && sameEmail(r.actor, ADMIN.email));
    expect(top, 'login | admin | Signed in with Email row').toMatchObject({ action: 'login', detail: 'Signed in with Email' });
    observe('Sign-in made through POST /api/auth/login (same request as the login form).');
  });

  test('TC-AUD-017 - User login is logged', async ({ auditLog }) => {
    const mark = await auditMark();
    expect((await apiLogin(USER)).status()).toBe(200);
    const event = await waitForAudit(mark, (a) => a.action === 'login' && sameEmail(a.actor, USER.email), 'user login');
    expect(event.detail, "'Signed in with Email'").toBe('Signed in with Email');

    await auditLog.open();
    const row = (await auditLog.readRows()).find((r) => r.action === 'login' && sameEmail(r.actor, USER.email));
    expect(row, "login row with the user's email").toMatchObject({ detail: 'Signed in with Email' });
  });

  test('TC-AUD-018 - Logout is logged', async ({ auditLog }) => {
    await auditLog.open();
    const mark = await auditMark();
    // 1. Log out  2. Log in
    await auditLog.logout();
    await auditLog.signInAgain(await adminSession(), PANEL_PATHS.audit);
    await auditLog.waitReady();

    const logout = await waitForAudit(mark, (a) => a.action === 'logout' && sameEmail(a.actor, ADMIN.email), 'admin logout');
    expect(logout.detail, "'Signed out'").toBe('Signed out');
    const login = await waitForAudit(mark, (a) => a.action === 'login' && sameEmail(a.actor, ADMIN.email), 'admin login after the logout');
    expect(login.ts, 'logout recorded just before the new login').toBeGreaterThanOrEqual(logout.ts);

    // 3. Open Audit log
    const rows = await auditLog.readRows();
    const logoutIndex = rows.findIndex((r) => r.action === 'logout' && sameEmail(r.actor, ADMIN.email));
    const loginIndex = rows.findIndex((r) => r.action === 'login' && sameEmail(r.actor, ADMIN.email));
    expect(logoutIndex, 'logout row shown').toBeGreaterThanOrEqual(0);
    expect(loginIndex, 'new login listed above the logout').toBeLessThan(logoutIndex);
  });

  test('TC-AUD-019 - One login creates exactly one event', async ({ auditLog }) => {
    const mark = await auditMark();
    // 1. Log in once
    expect((await apiLogin(ADMIN)).status()).toBe(200);
    // Page loads, reloads and token checks must not add login events.
    await auditLog.open();
    await auditLog.reload();
    await auditLog.reload();
    await auditLog.waitReady();

    await waitForAudit(mark, (a) => a.action === 'login' && sameEmail(a.actor, ADMIN.email), 'the login');
    const logins = (await auditSince(mark)).filter((a) => a.action === 'login' && sameEmail(a.actor, ADMIN.email));
    expect(logins, 'exactly one login event per sign-in').toHaveLength(1);
  });

  test('TC-AUD-020 - Failed login is logged', async ({ auditLog }) => {
    const mark = await auditMark();
    // 1. Wrong password (one attempt only: sign-in locks after 3)
    expect((await apiLogin({ email: ADMIN.email, password: WRONG_PASSWORD })).status(), 'wrong password refused').toBeGreaterThanOrEqual(400);
    // 2. Unknown email
    expect((await apiLogin({ email: UNREGISTERED_EMAIL, password: WRONG_PASSWORD })).status(), 'unknown email refused').toBeGreaterThanOrEqual(400);

    // 3. Log in as admin and open Audit log
    const failed = (a: AuditEntry, email: string) =>
      /fail|denied|blocked|invalid|reject|wrong/i.test(`${a.action} ${a.detail}`) && `${a.actor} ${a.detail}`.toLowerCase().includes(email.toLowerCase());
    await waitForAudit(mark, (a) => failed(a, ADMIN.email), 'failed login (wrong password) with the email');
    await waitForAudit(mark, (a) => failed(a, UNREGISTERED_EMAIL), 'failed login (unknown email) with the email');

    const added = await auditSince(mark);
    for (const a of added) expect(`${a.actor} ${a.detail}`, 'attempted password never logged').not.toContain(WRONG_PASSWORD);
    await auditLog.open();
    await auditLog.searchFor(UNREGISTERED_EMAIL);
    await expect(auditLog.rows.first(), 'failed attempt listed on the page').toBeVisible();
  });

  test('TC-AUD-021 - Agent deletion is logged', async ({ page }) => {
    const admin = new AdminAgentsPage(page);
    const name = `PW Audit Agent ${Date.now()}`;
    await admin.openAsAdmin(PANEL_PATHS.agents);
    await addAgents(page, [makeAgent({ name })]);
    await admin.waitReady();
    const mark = await auditMark();

    // 1. Delete the agent from Agents
    await admin.deleteAgent(name);
    await expect(admin.rows.filter({ hasText: name })).toHaveCount(0);

    const event = await waitForAudit(mark, (a) => a.action === 'agent_deleted' && a.detail.includes(name), 'agent_deleted');
    expect(sameEmail(event.actor, ADMIN.email), 'actor is the admin').toBe(true);

    // 2. Open Audit log
    await page.goto(PANEL_PATHS.audit);
    const row = page.getByTestId('adm-audit-row').filter({ hasText: name }).first();
    await expect(row, "agent_deleted row with the agent's name").toBeVisible({ timeout: PANEL_TIMEOUTS.ready });
    await expect(row).toContainText('agent_deleted');
  });

  test('TC-AUD-022 - Agent creation and edit are logged', async ({ page, browser, policy }) => {
    await policy.set({ allowAgentCreate: true });
    const list = new AgentsListPage(page);
    const detail = new AgentDetailPage(page);
    const name = `PW Audit Create ${Date.now()}`;
    await list.openAsAdmin(PANEL_PATHS.workspaceAgents);
    const mark = await auditMark();

    // 1. Create an agent as admin
    await list.createAgent({ name, client: 'PW Audit Client', source: 'Zoho Books', instructions: 'Answer only from the uploaded documents of this client, clearly.' });
    const id = decodeURIComponent(new URL(page.url()).hash).match(/^#agent-(.+?)(?:-(?:knowledge|config|analytics))?$/)?.[1];
    expect(id, 'new agent opened').toBeTruthy();
    // 2. Edit it
    await detail.open(id!, 'config');
    await detail.nameInput.fill(`${name} edited`);
    await detail.saveOk();

    await waitForAudit(mark, (a) => /creat|add/.test(eventText(a)) && /agent/.test(eventText(a)) && a.detail.includes(name), 'agent created (admin)', 15_000);
    await waitForAudit(mark, (a) => /updat|edit|chang|renam/.test(eventText(a)) && a.detail.includes(name), 'agent updated (admin)', 15_000);

    // 3. Create an agent as a user
    const { page: userPage, session } = await openAppAs(browser, USER, PANEL_PATHS.workspaceAgents);
    try {
      const userName = `PW Audit User Agent ${Date.now()}`;
      await new AgentsListPage(userPage).createAgent({
        name: userName,
        client: 'PW Audit User Client',
        source: 'Zoho Books',
        instructions: 'Answer only from the uploaded documents of this client, clearly.',
      });
      const created = await waitForAudit(mark, (a) => /creat|add/.test(eventText(a)) && a.detail.includes(userName), 'agent created (user)', 15_000);
      expect(sameEmail(created.actor, session.user.email), 'actor is the user').toBe(true);
    } finally {
      await userPage.context().close();
    }
  });

  test('TC-AUD-023 - User management actions are logged', async ({ temp }) => {
    const mark = await auditMark();
    // Create, edit, suspend, activate, reset password, delete
    const user = await temp.create({ tag: 'audit-mgmt' });
    expect((await patchUser(user.id, { name: 'PW Auto Audit Edited' })).status()).toBeLessThan(300);
    expect((await patchUser(user.id, { status: 'suspended' })).status()).toBeLessThan(300);
    expect((await patchUser(user.id, { status: 'active' })).status()).toBeLessThan(300);
    const reset = await resetPasswordApi(user.id);
    expect(reset.status()).toBeLessThan(300);
    const tempPassword = String((await reset.json()).temporaryPassword ?? '');
    expect((await adminRequest('DELETE', `/api/users/${user.id}`)).status()).toBeLessThan(300);

    const about = (a: AuditEntry) => a.detail.toLowerCase().includes(user.email.toLowerCase());
    for (const [what, pattern] of [
      ['create', /creat|add/],
      ['edit', /updat|edit|chang|renam/],
      ['suspend', /suspend/],
      ['activate', /activ/],
      ['reset password', /reset/],
      ['delete', /delet|remov/],
    ] as const) {
      const event = await waitForAudit(mark, (a) => about(a) && pattern.test(eventText(a)), `user ${what}`, 15_000);
      expect(sameEmail(event.actor, ADMIN.email), `${what}: actor is the admin`).toBe(true);
    }
    for (const a of await auditSince(mark)) {
      expect(a.detail, 'no password in the detail').not.toContain(TEST_PASSWORD);
      if (tempPassword) expect(a.detail, 'temporary password not logged').not.toContain(tempPassword);
    }
  });

  test('TC-AUD-024 - ERP Add record is logged', async ({ records }) => {
    const mark = await auditMark();
    // 1. Add a record in ERP Data (same request as the form)
    const record = await records.create('companies');
    const id = String(record.company_id);

    const event = await waitForAudit(
      mark,
      (a) => /record|creat|add|insert/.test(eventText(a)) && (a.detail.includes(id) || a.detail.includes(String(record.name))),
      'ERP record added',
      15_000,
    );
    expect(event.detail, 'event names the collection').toMatch(/compan/i);
    expect(sameEmail(event.actor, ADMIN.email), 'actor is the admin').toBe(true);
  });

  test('TC-AUD-025 - Settings changes are logged', async ({ settings, policy }) => {
    await policy.remember();
    await settings.open();
    const mark = await auditMark();
    // 1. Each toggle OFF then ON
    for (const key of POLICY_KEYS) {
      await settings.setTo(key, !(await settings.isOn(key)));
      await settings.setTo(key, !(await settings.isOn(key)));
    }
    for (const key of POLICY_KEYS) {
      const label = POLICY_LABELS[key].title.toLowerCase();
      const about = (a: AuditEntry) => /polic|setting|permission/.test(eventText(a)) && (eventText(a).includes(key.toLowerCase()) || eventText(a).includes(label));
      await waitForAudit(mark, about, `change of ${key}`, 15_000);
      const events = (await auditSince(mark)).filter(about);
      expect(events.length, `${key}: one event per change (2 changes)`).toBe(2);
      for (const e of events) expect(e.detail, `${key}: new value named`).toMatch(/\b(on|off|true|false|enabled|disabled)\b/i);
    }
  });

  test('TC-AUD-026 - SQL export and data restore are logged', async ({ page, settings }) => {
    await settings.open();
    const mark = await auditMark();
    // 1. Export current data as SQL
    await exportFrom(page, () => settings.exportSql.click());
    await waitForAudit(mark, (a) => /export|sql/.test(eventText(a)), 'SQL export', 15_000);

    // 2. Restore sample ERP data (resets MongoDB for every user; off with SKIP_ERP_RESTORE=1)
    if (SKIP_ERP_RESTORE) {
      observe('SKIP_ERP_RESTORE=1: the restore part was not run.');
      return;
    }
    await settings.restoreDb.click();
    await settings.confirmButton.click();
    await expect(settings.toast(PANEL_TEXT.restored)).toBeVisible({ timeout: PANEL_TIMEOUTS.server });
    const restore = await waitForAudit(mark, (a) => /restor/.test(eventText(a)), 'data restore', 15_000);
    expect(sameEmail(restore.actor, ADMIN.email), 'actor is the admin').toBe(true);
    expect(Date.now() - restore.ts, 'time correct').toBeLessThan(5 * 60_000);
  });

  test('TC-AUD-027 - Document upload is logged', async ({ browser, policy }) => {
    await policy.set({ allowUploads: true });
    const { page, session } = await openAppAs(browser, USER, PANEL_PATHS.chat);
    try {
      const agent = makeAgent({ name: `PW Upload Agent ${Date.now()}`, ownerId: session.user.id });
      await addAgents(page, [agent]);
      const detail = new AgentDetailPage(page);
      await detail.open(agent.id, 'knowledge');
      const mark = await auditMark();
      const fileName = `sample-${Date.now()}.txt`;
      await detail.upload([textFile(fileName, 'Sample knowledge document for the audit check.')]);

      const event = await waitForAudit(mark, (a) => /upload|document/.test(eventText(a)) && a.detail.includes(fileName), 'document upload', 15_000);
      expect(sameEmail(event.actor, session.user.email), 'event names the user').toBe(true);
    } finally {
      await page.context().close();
    }
    observe('The sheet uses sample.pdf; uploads accept .txt/.csv/.md/.json, so a .txt file is uploaded.');
  });

});
