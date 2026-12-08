import { expect, type Locator, type Page } from '@playwright/test';
import { observe } from '../../login/support/fixtures';
import type { AdminDashboardPage } from './admin-dashboard.page';
import type { ChatPage } from './chat.page';
import { DASH_IDS, DASH_TEXT, DASH_TIMEOUTS } from './dashboard-config';
import { failAi, FAKE_SECRETS, useNovaLive, type AiFault } from './mocks';

/** A question that does not hit the company database, so Nova Live has to call the AI provider. */
export const GENERAL_QUESTION =
  'In one sentence, what is the difference between accounts receivable and accounts payable?';

/**
 * Clicks a dashboard AI button (Generate briefing / Ask Copilot card) and checks that the
 * chat workspace opened with that button's prompt in the composer. Returns the prompt.
 */
export async function openPrompt(button: Locator, chat: ChatPage): Promise<string> {
  const prompt = (await button.getAttribute('data-value')) ?? '';
  expect(prompt, 'button carries a Copilot prompt').not.toBe('');
  await button.click();
  await chat.expectOpenedWith(prompt);
  return prompt;
}

/**
 * Opens the dashboard with Nova Live (server AI) on and the AI provider failing as `fault`,
 * then sends the prompt of `button(dashboard)`. When the prompt is answered from the company
 * database without calling the AI, a general question is sent too, so the AI error handling
 * is still exercised. Returns true when the AI provider was called.
 */
export async function sendWithAiFault(
  page: Page,
  adminDashboard: AdminDashboardPage,
  chat: ChatPage,
  button: (dashboard: AdminDashboardPage) => Locator,
  fault: AiFault,
  answerTimeout = DASH_TIMEOUTS.reply,
): Promise<boolean> {
  await adminDashboard.openAsAdmin();
  await useNovaLive(page);
  await adminDashboard.waitReady();
  const ai = await failAi(page, fault, DASH_TIMEOUTS.slowAi);

  await openPrompt(button(adminDashboard), chat);
  await expect(chat.modelName, 'chat uses Nova Live (server AI)').toHaveText('Nova Live');
  await chat.sendAndWait(answerTimeout);
  if (ai.calls === 0) {
    observe(
      'The prompt was answered from the company database without calling the AI provider; a general question was sent to exercise the AI error handling.',
    );
    await chat.composer.fill(GENERAL_QUESTION);
    await chat.sendAndWait(answerTimeout);
  }
  return ai.calls > 0;
}

/**
 * Skip reason when Nova Live does not reach the AI provider, e.g. AI is turned off on the server
 * (GET /api/ai/status). Then AI error handling cannot be tested, so the test skips instead of failing.
 */
export const AI_BLOCKED =
  'Nova Live was selected, but /api/ai/complete was never requested (AI turned off on the server, or DASH-04 is back), so AI error handling cannot be tested from the UI';

/** How the app showed a failed Nova Live call. */
export interface AiFailureView {
  /** error-note: error box with Retry. fallback: Nova Local answer with a "... This answer comes from Nova Local." note. */
  how: 'error-note' | 'fallback';
  message: string;
  retry: Locator;
}

/**
 * The app shows a failed Nova Live call in one of two ways:
 *   - general questions: an error box ("Nova Live is busy right now...") with a Retry button;
 *   - briefing / Ask Copilot worklists: the Nova Local answer, starting with a note that says
 *     why Nova Live failed, e.g. "Nova Live is busy right now. Wait a minute and try again.
 *     This answer comes from Nova Local.", with Regenerate.
 * Both tell the user what happened and let them try again, so both are accepted here.
 */
export async function aiFailureShown(chat: ChatPage): Promise<AiFailureView> {
  const note = chat.errorNote.last();
  const fallback = chat.lastReply.getByText(DASH_TEXT.aiFallback).first();
  await expect(note.or(fallback).first(), 'the AI failure is shown to the user').toBeVisible({ timeout: DASH_TIMEOUTS.ready });
  if (await note.isVisible()) {
    return { how: 'error-note', message: (await note.innerText()).trim(), retry: chat.retryButton.last() };
  }
  const message = (await fallback.innerText()).trim();
  observe(`Nova Live failed; the app answered with Nova Local and said so ("${message}").`);
  return {
    how: 'fallback',
    message,
    retry: chat.lastReply.getByTestId(DASH_IDS.regenerate),
  };
}

/** Nothing secret or technical from the mocked error reached the screen. */
export async function expectNoSecretsShown(page: Page): Promise<void> {
  const text = await page.locator('body').innerText();
  expect(text, 'no API key in the UI').not.toContain(FAKE_SECRETS.apiKey);
  expect(text, 'no stack trace in the UI').not.toMatch(/server\.js|\bat \S+ \(/);
  expect(text, 'no raw error JSON in the UI').not.toMatch(DASH_TEXT.rawJson);
}
