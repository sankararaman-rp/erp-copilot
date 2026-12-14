import { test, expect, observe } from '../../admin-common/support/fixtures';
import { ChatPage } from '../../dashboard/support/chat.page';
import { AgentsListPage } from '../../agents/support/agents.page';
import { PANEL_PATHS, PANEL_TIMEOUTS } from '../../admin-common/support/panels-config';
import { Workspace } from '../../admin-common/support/panels.page';
import { expectNoAcceptingEndpoint, giveUserAgent, openUserWorkspace, workspaceState } from '../support/settings-helpers';

/**
 * Settings > Allow agent creation (TC-SET-027..032).
 * Agents are kept in each browser (localStorage); there is no agents API on the server, so the API case
 * checks nothing on the server accepts an agent and records that as an observation.
 */
const newAgent = (name: string) => ({
  name,
  client: 'QA Client',
  source: 'Zoho Books',
  instructions: 'Answer only from the QA client documents and say clearly when something is not covered.',
});
const userIdOf = (page: import('@playwright/test').Page) =>
  page.evaluate(() => JSON.parse(localStorage.getItem('erp-copilot-session') || '{}').userId as string);

test.describe('Settings - Allow agent creation', () => {
  test.beforeEach(async ({ policy }) => {
    await policy.remember();
  });

  test('TC-SET-027 - ON: user can create an agent', async ({ browser, policy }) => {
    await policy.set({ allowAgentCreate: true });
    const { page, ws } = await openUserWorkspace(browser);
    try {
      expect(await ws.createAgentControls(), 'create control shown').toBeGreaterThan(0);
      const name = `QA Agent ${Date.now() % 100000}`;
      await new AgentsListPage(page).createAgent(newAgent(name));
      expect((await workspaceState(page)).agents.map((a) => a.name), 'agent created').toContain(name);
    } finally {
      await page.context().close();
    }
  });

  test('TC-SET-028 - OFF: create control blocked in UI', async ({ browser, policy }) => {
    await policy.set({ allowAgentCreate: false });
    const { page, ws } = await openUserWorkspace(browser);
    try {
      expect(await ws.createAgentControls(), "no 'New agent' / 'Create a new agent' control").toBe(0);
      await ws.goto(PANEL_PATHS.createAgent);
      await expect(ws.accessDenied, '#create-agent is refused').toBeVisible({ timeout: PANEL_TIMEOUTS.ui });
      await expect(ws.builderPage, 'builder not shown').toHaveCount(0);
    } finally {
      await page.context().close();
    }
  });

  test('TC-SET-029 - OFF: API create blocked', async ({ browser, policy }) => {
    await policy.set({ allowAgentCreate: false });
    const { page, token } = await openUserWorkspace(browser);
    try {
      const agent = { name: 'QA Agent API', client: 'QA', instructions: 'Answer only from the QA client documents.' };
      await expectNoAcceptingEndpoint(
        token,
        ['/api/agents', '/api/agent', '/api/workspace/agents'].map((path) => ({ method: 'POST', path, data: agent })),
        'create agent with a user token (agent creation OFF)',
      );
      observe('Agents are stored in the browser; the server has no create-agent endpoint.');
    } finally {
      await page.context().close();
    }
  });

  test('TC-SET-030 - OFF: existing user agents', async ({ browser, policy }) => {
    await policy.set({ allowAgentCreate: true });
    const { page, ws } = await openUserWorkspace(browser);
    try {
      const agentId = await giveUserAgent(page, await userIdOf(page), 'PW Existing User Agent');
      await policy.set({ allowAgentCreate: false });
      await page.reload();

      // 1. Opens and chats with the existing agent
      await ws.goto(`/#agent-${agentId}`);
      await expect(ws.accessDenied, 'own agent still opens').toHaveCount(0);
      await expect(page.getByTestId('page-agent'), 'agent page shown').toBeVisible({ timeout: PANEL_TIMEOUTS.ui });
      await page.getByTestId('btn-start-chat').click();
      const chat = new ChatPage(page);
      await expect(chat.composer).toBeVisible({ timeout: PANEL_TIMEOUTS.ui });
      await chat.composer.fill('Summarize the approval process');
      await chat.sendAndWait(PANEL_TIMEOUTS.reply);
      expect((await chat.replyText()).length, 'chat works').toBeGreaterThan(0);

      // 2. Edit / delete: record what the app allows (the rule is not documented in the sheet).
      await ws.goto(`/#agent-${agentId}-config`);
      const canEdit = await page.getByTestId('btn-save-config').isVisible().catch(() => false);
      const canDelete = await page.getByTestId('btn-delete-agent-config').isVisible().catch(() => false);
      observe(`Agent creation OFF: the owner ${canEdit ? 'can' : 'cannot'} edit and ${canDelete ? 'can' : 'cannot'} delete their existing agent.`);
    } finally {
      await page.context().close();
    }
  });

  test('TC-SET-031 - OFF: admin can still create agents', async ({ settings, page, policy }) => {
    await policy.set({ allowAgentCreate: false });
    await settings.openAsAdmin(PANEL_PATHS.workspaceAgents);
    expect(await new Workspace(page).createAgentControls(), 'admin sees the create control').toBeGreaterThan(0);
    const name = `Admin QA Agent ${Date.now() % 100000}`;
    await new AgentsListPage(page).createAgent(newAgent(name));
    expect((await workspaceState(page)).agents.map((a) => a.name), 'created').toContain(name);
  });

  test('TC-SET-032 - All three toggles OFF', async ({ browser, policy }) => {
    await policy.set({ allowLive: false, allowUploads: false, allowAgentCreate: false });
    const { page, ws } = await openUserWorkspace(browser);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });
    try {
      // 1. Logged in, 2. normal chat with an existing agent
      const agentId = await giveUserAgent(page, await userIdOf(page));
      await ws.goto(`/#agent-${agentId}`);
      await page.getByTestId('btn-start-chat').click();
      const chat = new ChatPage(page);
      await expect(chat.composer).toBeVisible({ timeout: PANEL_TIMEOUTS.ui });
      await chat.composer.fill('What does the chart of accounts look like?');
      await chat.sendAndWait(PANEL_TIMEOUTS.reply);
      expect((await chat.replyText()).length, 'chat works').toBeGreaterThan(0);
      await expect(page.locator('body'), 'no broken UI').not.toContainText(/something went wrong|undefined|NaN/);
      expect(errors, 'no console errors').toEqual([]);
    } finally {
      await page.context().close();
    }
  });
});
