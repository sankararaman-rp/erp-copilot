import { test, expect, observe } from '../../admin-common/support/fixtures';
import { rawRequest } from '../../dashboard/support/admin-api';
import { ChatPage } from '../../dashboard/support/chat.page';
import { adminRequest } from '../../admin-common/support/panels-api';
import { PANEL_PATHS, PANEL_TEXT, PANEL_TIMEOUTS } from '../../admin-common/support/panels-config';
import { Workspace } from '../../admin-common/support/panels.page';
import { openUserWorkspace, serverAiEnabled } from '../support/settings-helpers';

/**
 * Settings > Allow Nova Live AI (TC-SET-013..019).
 * Nova Live works through the server (GET /api/ai/status, POST /api/ai/complete). When the server has
 * no AI configured, Live is "Not available in this view" for everyone: the ON cases then check what
 * they can and record that as an observation.
 */
const QUESTION = 'How many companies are there?';

async function ask(page: import('@playwright/test').Page, question = QUESTION): Promise<string> {
  const chat = new ChatPage(page);
  await chat.composer.fill(question);
  await chat.sendAndWait(PANEL_TIMEOUTS.reply);
  return chat.replyText();
}

test.describe('Settings - Allow Nova Live AI', () => {
  test.beforeEach(async ({ policy }) => {
    await policy.remember();
  });

  test('TC-SET-013 - ON: user can switch to Live AI', async ({ browser, policy }) => {
    await policy.set({ allowLive: true });
    const aiOn = await serverAiEnabled();
    const { page, ws } = await openUserWorkspace(browser);
    try {
      await ws.openModelPicker();
      if (!aiOn) {
        observe('The server has no AI configured (GET /api/ai/status: enabled=false), so Nova Live is not available to anyone.');
        await expect(ws.modelLive, 'reason shown').toContainText(/not available/i);
        return;
      }
      expect(await ws.liveSelectable(), 'Live AI option usable').toBe(true);
      await ws.modelLive.click();
      await expect(ws.modelName, 'Nova Live selected').toHaveText('Nova Live');
      expect((await ask(page)).length, 'Live AI answers').toBeGreaterThan(0);
    } finally {
      await page.context().close();
    }
  });

  test('TC-SET-014 - OFF: option hidden or disabled for users', async ({ browser, policy }) => {
    await policy.set({ allowLive: false });
    const { page, ws } = await openUserWorkspace(browser);
    try {
      await ws.openModelPicker();
      expect(await ws.liveSelectable(), 'Live AI option disabled').toBe(false);
      await expect(ws.modelLive, "'disabled by admin' style message").toContainText(PANEL_TEXT.liveOff);
      await ws.modelLive.click({ force: true });
      await expect(ws.modelName, 'stays on Nova Local').toHaveText('Nova Local');
      await page.keyboard.press('Escape');
      expect((await ask(page)).length, 'normal answers still work').toBeGreaterThan(0);
    } finally {
      await page.context().close();
    }
  });

  test('TC-SET-015 - OFF while a user is using Live AI', async ({ browser, policy }) => {
    await policy.set({ allowLive: true });
    const aiOn = await serverAiEnabled();
    const { page, ws } = await openUserWorkspace(browser);
    try {
      if (aiOn) {
        await ws.openModelPicker();
        await ws.modelLive.click();
        await expect(ws.modelName).toHaveText('Nova Live');
      } else observe('Server AI is not configured: the user could not be on Live AI before the change.');

      // 1. Admin turns the toggle OFF
      await policy.set({ allowLive: false });
      // 2. User refreshes and sends a message
      await ws.goto(PANEL_PATHS.chat);
      await expect(ws.composer).toBeVisible({ timeout: PANEL_TIMEOUTS.ready });
      await expect(ws.modelName, 'falls back to Nova Local').toHaveText('Nova Local');
      expect((await ask(page)).length, 'chat keeps working, no error page').toBeGreaterThan(0);
    } finally {
      await page.context().close();
    }
  });

  test('TC-SET-016 - OFF: API bypass blocked', async ({ browser, policy }) => {
    await policy.set({ allowLive: false });
    const { page, token } = await openUserWorkspace(browser);
    try {
      const res = await rawRequest('POST', '/api/ai/complete', token, { prompt: QUESTION });
      const body = await res.text();
      test.info().annotations.push({ type: 'response', description: `POST /api/ai/complete (user, Live OFF): ${res.status()} ${body.slice(0, 120)}` });
      expect(res.status(), 'server rejects the Live AI request').toBe(403);
      expect(body, 'no Live AI answer').not.toMatch(/"t"\s*:|"done"\s*:\s*true/);
    } finally {
      await page.context().close();
    }
  });

  test('TC-SET-017 - OFF: admin keeps access', async ({ settings, page, policy }) => {
    await policy.set({ allowLive: false });
    await settings.openAsAdmin(PANEL_PATHS.chat);
    const ws = new Workspace(page);
    await ws.openModelPicker();
    if (!(await serverAiEnabled())) {
      observe('Server AI is not configured, so Nova Live is not available to the admin either.');
      await expect(ws.modelLive, 'not blamed on the admin setting').not.toContainText(/turned off by your admin/i);
      return;
    }
    expect(await ws.liveSelectable(), 'Live AI usable for the admin').toBe(true);
    await ws.modelLive.click();
    await expect(ws.modelName).toHaveText('Nova Live');
    expect((await ask(page)).length, 'admin gets an answer').toBeGreaterThan(0);
  });

  test('TC-SET-018 - ON again restores access', async ({ browser, policy }) => {
    await policy.set({ allowLive: false });
    const { page, ws } = await openUserWorkspace(browser);
    try {
      await ws.openModelPicker();
      expect(await ws.liveSelectable(), 'OFF first').toBe(false);

      await policy.set({ allowLive: true });
      // User refreshes (no re-login). Going to the page already open is not a reload, so reload for real.
      await page.keyboard.press('Escape');
      await page.reload();
      await ws.openModelPicker();
      await expect(ws.modelLive, "no 'turned off by your admin' any more").not.toContainText(/turned off by your admin/i);
      if (await serverAiEnabled()) expect(await ws.liveSelectable(), 'Live AI option back').toBe(true);
      else observe('Server AI is not configured: the option says "Not available in this view" for everyone.');
    } finally {
      await page.context().close();
    }
  });

  test("TC-SET-019 - User's Claude account details stay private", async ({ policy }) => {
    await policy.set({ allowLive: true });
    const claudeSecret = /sk-ant-|claude[_-]?(token|key|session|account|credential)|api[_-]?key|oauth[_-]?token/i;
    for (const path of ['/api/users', '/api/admin/audit', '/api/auth/me', '/api/ai/status']) {
      const res = await adminRequest('GET', path);
      const body = await res.text();
      expect(body, `${path}: no Claude credentials`).not.toMatch(claudeSecret);
    }
    observe('Each user’s own Claude connection is not visible to this test; checked that no admin page data or log carries Claude credentials.');
  });
});
