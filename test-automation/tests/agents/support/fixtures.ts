import { expect as baseExpect, type Browser, type Page } from '@playwright/test';
import { test as base, expect, newCleanPage, observe } from '../../login/support/fixtures';
import { saveTestCaseScreenshot } from '../../login/support/screenshot';
import type { Credentials } from '../../login/support/test-data';
import { signIn, type SignedIn } from '../../dashboard/support/admin-api';
import { seedSession } from '../../dashboard/support/admin-dashboard.page';
import { ChatPage } from '../../dashboard/support/chat.page';
import { TempUsers } from '../../users/support/fixtures';
import { AGENTS_IDS, AGENTS_PATHS, AGENTS_TIMEOUTS, categoryOf, resultsFor } from './agents-config';
import { AdminAgentsPage, AgentDetailPage, AgentsListPage } from './agents.page';

/**
 * Fixtures for all Agents tests (on top of the login fixtures: loginPage, dashboard).
 * All page objects share the test's `page`. Every test also saves a full-page screenshot of
 * its result as
 *   test-results/agents/<category>/screenshots/<browser>/test-case-agents-<category>-<TC number>.png
 * where <category> is the spec's folder (admin-agents-panel, agent-overview, ...).
 */
export const test = base.extend<{
  adminAgents: AdminAgentsPage;
  agentDetail: AgentDetailPage;
  agentsList: AgentsListPage;
  chat: ChatPage;
  temp: TempUsers;
  /** Uncaught JavaScript errors on the page during the test. */
  pageErrors: string[];
  /** Browser dialogs (alert/confirm) opened during the test - an XSS payload would open one. */
  dialogs: string[];
  resultScreenshot: void;
}>({
  adminAgents: async ({ page }, use) => {
    await use(new AdminAgentsPage(page));
  },
  agentDetail: async ({ page }, use) => {
    await use(new AgentDetailPage(page));
  },
  agentsList: async ({ page }, use) => {
    await use(new AgentsListPage(page));
  },
  chat: async ({ page }, use) => {
    await use(new ChatPage(page));
  },
  temp: async ({}, use) => {
    const temp = new TempUsers();
    await use(temp);
    await temp.cleanup();
  },
  pageErrors: async ({ page }, use) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await use(errors);
  },
  dialogs: async ({ page }, use) => {
    const opened: string[] = [];
    page.on('dialog', (dialog) => {
      opened.push(`${dialog.type()}: ${dialog.message()}`);
      dialog.dismiss().catch(() => {});
    });
    await use(opened);
  },
  resultScreenshot: [
    async ({ page }, use, testInfo) => {
      await use();
      const { folder, prefix } = resultsFor(categoryOf(testInfo.file));
      await saveTestCaseScreenshot(page, testInfo, { resultsFolder: folder, prefix }).catch(() => {
        // the page may already be closed; never fail a test because of its screenshot
      });
    },
    { auto: true },
  ],
});

export { expect, newCleanPage, observe };

/**
 * A second tab in the SAME browser context (same storage and session), opened on `path`.
 * Close it with page.close().
 */
export async function openSecondTab(page: Page, path: string): Promise<Page> {
  const second = await page.context().newPage();
  await second.goto(path);
  await baseExpect(second.getByText(/loading the company database/i).filter({ visible: true })).toHaveCount(0, {
    timeout: AGENTS_TIMEOUTS.ready,
  });
  return second;
}

/**
 * Opens the app in a NEW browser context, signed in as `creds` through the API (no login
 * form). Close it with page.context().close().
 */
export async function openAppAs(
  browser: Browser,
  creds: Credentials,
  path = AGENTS_PATHS.chat,
): Promise<{ page: Page; session: SignedIn }> {
  const page = await newCleanPage(browser);
  const session = await signIn(creds);
  await seedSession(page, session);
  await page.goto(path);
  await baseExpect(
    page
      .getByTestId(AGENTS_IDS.composer)
      .or(page.getByTestId(AGENTS_IDS.adminLayout))
      .or(page.getByTestId(AGENTS_IDS.accessDenied))
      .or(page.getByTestId(AGENTS_IDS.agentPage))
      .or(page.getByTestId(AGENTS_IDS.notFound))
      .first(),
    `${creds.email} is signed in`,
  ).toBeVisible({ timeout: AGENTS_TIMEOUTS.ready });
  return { page, session };
}

/**
 * Starts a chat with an agent from its detail page (Start chat), asks `question` and waits for
 * the answer. Returns the answer text.
 */
export async function askAgent(agentDetail: AgentDetailPage, chat: ChatPage, agentId: string, question: string): Promise<string> {
  await agentDetail.open(agentId);
  await agentDetail.startChat.click();
  await baseExpect(chat.composer).toBeVisible({ timeout: AGENTS_TIMEOUTS.ui });
  return askInOpenChat(chat, question);
}

/** Asks `question` in the chat that is open now and waits for the answer. */
export async function askInOpenChat(chat: ChatPage, question: string): Promise<string> {
  await chat.composer.fill(question);
  await chat.sendAndWait(AGENTS_TIMEOUTS.reply);
  return chat.replyText();
}
