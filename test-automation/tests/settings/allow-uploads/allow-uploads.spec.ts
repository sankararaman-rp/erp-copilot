import { test, expect, observe } from '../../admin-common/support/fixtures';
import { PANEL_PATHS, PANEL_TEXT, PANEL_TIMEOUTS } from '../../admin-common/support/panels-config';
import { Workspace } from '../../admin-common/support/panels.page';
import { expectNoAcceptingEndpoint, giveUserAgent, openUserWorkspace, workspaceState } from '../support/settings-helpers';

/**
 * Settings > Allow document uploads (TC-SET-020..026).
 * Documents are kept in each browser (localStorage), not on the server, so there is no upload API:
 * the API cases check that nothing on the server accepts an upload and record that as an observation.
 * The sheet's sample.pdf is replaced by a small .txt file (same upload path, no PDF parsing involved).
 */
const txt = (name: string, text: string) => ({ name, mimeType: 'text/plain', buffer: Buffer.from(text, 'utf8') });
const SAMPLE = () => txt(`pw_sample_${Date.now()}.txt`, 'Sample upload for the document permission test. Petty cash account is 1010.');
const UPLOAD_ENDPOINTS = ['/api/docs', '/api/documents', '/api/upload', '/api/uploads', '/api/knowledge', '/api/agents/pw-user-agent/docs'];

test.describe('Settings - Allow document uploads', () => {
  test.beforeEach(async ({ policy }) => {
    await policy.remember();
  });

  test('TC-SET-020 - ON: user can upload and add text', async ({ browser, policy }) => {
    await policy.set({ allowUploads: true });
    const { page, ws } = await openUserWorkspace(browser);
    try {
      const userId = await page.evaluate(() => JSON.parse(localStorage.getItem('erp-copilot-session') || '{}').userId);
      await giveUserAgent(page, userId);
      await ws.goto(PANEL_PATHS.knowledge);
      await expect(ws.uploadsDisabled, 'uploads allowed').toHaveCount(0);

      // 1. Upload a file
      const file = SAMPLE();
      await ws.fileInput.setInputFiles(file);
      await expect(ws.toasts.getByText(/uploaded 1 document/i), 'upload succeeds').toBeVisible({ timeout: PANEL_TIMEOUTS.ui });

      // 2. Add text
      const title = `pw_text_${Date.now()}`;
      await ws.docTitle.fill(title);
      await ws.docContent.fill('Short text added by the upload permission test.');
      await ws.addDoc.click();
      await expect
        .poll(async () => (await workspaceState(page)).docs.map((d) => d.name), { message: 'both documents saved', timeout: PANEL_TIMEOUTS.ui })
        .toEqual(expect.arrayContaining([file.name, `${title}.txt`]));
    } finally {
      await page.context().close();
    }
  });

  test('TC-SET-021 - OFF: upload and add-text blocked in UI', async ({ browser, policy }) => {
    await policy.set({ allowUploads: false });
    const { page, ws } = await openUserWorkspace(browser, PANEL_PATHS.knowledge);
    try {
      const userId = await page.evaluate(() => JSON.parse(localStorage.getItem('erp-copilot-session') || '{}').userId);
      await giveUserAgent(page, userId);
      await ws.goto(PANEL_PATHS.knowledge);
      await expect(ws.uploadsDisabled, 'message shown').toHaveText(PANEL_TEXT.uploadsOff, { timeout: PANEL_TIMEOUTS.ready });
      await expect(ws.fileInput, 'no upload control').toHaveCount(0);
      await expect(ws.dropzone, 'no drop zone').toHaveCount(0);
      const pasteVisible = await ws.pasteForm.isVisible();
      if (pasteVisible) {
        // The add-text form may still be drawn; submitting must be refused.
        const before = (await workspaceState(page)).docs.length;
        await ws.docTitle.fill('pw_blocked_text');
        await ws.docContent.fill('This text must not be added while uploads are off.');
        await ws.addDoc.click();
        await expect(ws.toasts.getByText(PANEL_TEXT.uploadsOff), 'add-text refused with a message').toBeVisible({ timeout: PANEL_TIMEOUTS.ui });
        expect((await workspaceState(page)).docs.length, 'nothing added').toBe(before);
      }
    } finally {
      await page.context().close();
    }
  });

  test('TC-SET-022 - OFF: API upload blocked', async ({ browser, policy }) => {
    await policy.set({ allowUploads: false });
    const { page, token } = await openUserWorkspace(browser);
    try {
      await expectNoAcceptingEndpoint(
        token,
        UPLOAD_ENDPOINTS.map((path) => ({ method: 'POST', path, data: { name: 'sample.pdf', content: 'x' } })),
        'upload with a user token (uploads OFF)',
      );
      observe('Documents are stored in the browser; the server has no upload endpoint that could store a file.');
    } finally {
      await page.context().close();
    }
  });

  test('TC-SET-023 - OFF: API add-text blocked', async ({ browser, policy }) => {
    await policy.set({ allowUploads: false });
    const { page, token } = await openUserWorkspace(browser);
    try {
      await expectNoAcceptingEndpoint(
        token,
        UPLOAD_ENDPOINTS.map((path) => ({ method: 'POST', path, data: { title: 'pw_text', content: 'Short text added through the API.' } })),
        'add-text with a user token (uploads OFF)',
      );
      observe('Added text is stored in the browser; the server has no add-text endpoint.');
    } finally {
      await page.context().close();
    }
  });

  test('TC-SET-024 - OFF: existing documents remain', async ({ browser, policy }) => {
    await policy.set({ allowUploads: true });
    const { page, ws } = await openUserWorkspace(browser);
    try {
      const userId = await page.evaluate(() => JSON.parse(localStorage.getItem('erp-copilot-session') || '{}').userId);
      await giveUserAgent(page, userId);
      await ws.goto(PANEL_PATHS.knowledge);
      const file = SAMPLE();
      await ws.fileInput.setInputFiles(file);
      await expect(ws.toasts.getByText(/uploaded 1 document/i)).toBeVisible({ timeout: PANEL_TIMEOUTS.ui });

      await policy.set({ allowUploads: false });
      await page.reload();
      await ws.goto(PANEL_PATHS.knowledge);
      await expect(ws.uploadsDisabled, 'uploads now off').toBeVisible({ timeout: PANEL_TIMEOUTS.ready });
      await expect(page.getByText(file.name).first(), 'existing document still listed').toBeVisible({ timeout: PANEL_TIMEOUTS.ui });
      expect((await workspaceState(page)).docs.map((d) => d.name), 'still usable (kept)').toContain(file.name);
      observe('Answering from the kept document is covered by the agents suite (agent-knowledge); here the document is checked to stay listed and stored.');
    } finally {
      await page.context().close();
    }
  });

  test('TC-SET-025 - OFF: admin can still upload', async ({ settings, page, policy }) => {
    await policy.set({ allowUploads: false });
    await settings.openAsAdmin(PANEL_PATHS.knowledge);
    const ws = new Workspace(page);
    await expect(ws.uploadsDisabled, 'admin is not blocked').toHaveCount(0);
    const file = SAMPLE();
    await ws.fileInput.setInputFiles(file);
    await expect(ws.toasts.getByText(/uploaded 1 document/i), 'upload succeeds').toBeVisible({ timeout: PANEL_TIMEOUTS.ui });
  });

  test('TC-SET-026 - Toggle turned OFF during an upload', async ({ browser, policy }) => {
    await policy.set({ allowUploads: true });
    const { page, ws } = await openUserWorkspace(browser);
    try {
      const userId = await page.evaluate(() => JSON.parse(localStorage.getItem('erp-copilot-session') || '{}').userId);
      await giveUserAgent(page, userId);
      await ws.goto(PANEL_PATHS.knowledge);
      // Largest .txt the app accepts (1 MB); the sheet's 20 MB file is above every limit of the app.
      const content = 'Large upload line for the permission test.\n'.repeat(23_000).slice(0, 1_000_000);
      const big = txt(`pw_large_${Date.now()}.txt`, content);
      await ws.fileInput.setInputFiles(big);
      await policy.set({ allowUploads: false });
      await page.waitForTimeout(3_000);
      const saved = (await workspaceState(page)).docs.filter((d) => d.name === big.name) as { name: string; size?: number }[];
      expect(saved.length, 'saved once or not at all').toBeLessThanOrEqual(1);
      if (saved[0]?.size !== undefined) expect(saved[0].size, 'no half-saved document').toBe(big.buffer.length);
      await expect(page.locator('body'), 'no error page').not.toContainText(/something went wrong/i);
      observe('Uploads run in the browser; the user’s page keeps the permission it loaded until it refreshes.');
    } finally {
      await page.context().close();
    }
  });
});
