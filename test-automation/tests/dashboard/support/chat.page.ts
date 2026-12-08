import { expect, type Locator, type Page } from '@playwright/test';
import { DASH_IDS, DASH_TEXT, DASH_TIMEOUTS } from './dashboard-config';

/**
 * Chat workspace (#new / #chat-<id>), where "Generate briefing" and "Ask Copilot" land.
 * The composer is filled with the prompt; the admin sends it.
 */
export class ChatPage {
  readonly composer: Locator;
  readonly sendButton: Locator;
  readonly stopButton: Locator;
  readonly userMessages: Locator;
  readonly replies: Locator;
  readonly errorNote: Locator;
  readonly retryButton: Locator;
  readonly modelName: Locator;

  constructor(readonly page: Page) {
    this.composer = page.getByTestId(DASH_IDS.composer);
    this.sendButton = page.getByTestId(DASH_IDS.send);
    this.stopButton = page.getByTestId(DASH_IDS.stop);
    this.userMessages = page.getByTestId(DASH_IDS.userMessage);
    this.replies = page.getByTestId(DASH_IDS.assistantMessage);
    this.errorNote = page.getByTestId(DASH_IDS.errorNote);
    this.retryButton = page.getByTestId(DASH_IDS.retry);
    this.modelName = page.getByTestId(DASH_IDS.modelName);
  }

  get lastReply(): Locator {
    return this.replies.last();
  }

  /** Chat workspace is open with `prompt` waiting in the composer. */
  async expectOpenedWith(prompt: string): Promise<void> {
    await expect(this.page, 'chat workspace opens').toHaveURL(/#new$/, { timeout: DASH_TIMEOUTS.ready });
    await expect(this.composer, 'prompt is filled in').toHaveValue(prompt, { timeout: DASH_TIMEOUTS.ready });
  }

  /**
   * Records whether the "Stop generating" button (the loading state) ever appears, even
   * if the answer is so fast that a normal check would miss it. Read it with sawLoading().
   */
  async watchLoadingState(): Promise<void> {
    await this.page.evaluate((stopId) => {
      const w = window as unknown as { __pwSawStop?: boolean };
      w.__pwSawStop = !!document.querySelector(`[data-testid="${stopId}"]`);
      new MutationObserver(() => {
        if (document.querySelector(`[data-testid="${stopId}"]`)) w.__pwSawStop = true;
      }).observe(document.body, { childList: true, subtree: true });
    }, DASH_IDS.stop);
  }

  async sawLoading(): Promise<boolean> {
    return this.page.evaluate(() => !!(window as unknown as { __pwSawStop?: boolean }).__pwSawStop);
  }

  /** Clicks Send and waits until the new answer is complete. Returns the time taken (ms). */
  async sendAndWait(timeout = DASH_TIMEOUTS.reply): Promise<number> {
    const before = await this.replies.count();
    const started = Date.now();
    await this.sendButton.click();
    await this.waitForAnswer(before + 1, timeout);
    return Date.now() - started;
  }

  /** Waits until there are `count` answers and the last one has finished. */
  async waitForAnswer(count: number, timeout = DASH_TIMEOUTS.reply): Promise<void> {
    await expect(this.replies, 'an answer appears').toHaveCount(count, { timeout });
    await expect(this.stopButton, 'answer finishes').toHaveCount(0, { timeout });
    await expect(this.lastReply).not.toContainText(DASH_TEXT.stillAnswering, { timeout });
  }

  async replyText(): Promise<string> {
    return (await this.lastReply.innerText()).trim();
  }

  /** Answer text including its table view (charts only show a few labels). */
  async replyTextWithTable(): Promise<string> {
    const tableButton = this.lastReply.getByTestId(DASH_IDS.viewTable);
    if (await tableButton.isVisible()) await tableButton.click();
    return this.replyText();
  }

  /**
   * Numbers in the answer (sorted), ignoring the "How Nova answered · 4 steps · 2.2s" trace,
   * whose timings change from run to run.
   */
  async answerFigures(): Promise<string[]> {
    const answer = (await this.replyTextWithTable()).split(/How Nova answered/)[0];
    return [...answer.matchAll(/\d[\d,]*(\.\d+)?\s?[KMB%]?/g)].map((m) => m[0].trim()).sort();
  }

  /**
   * Names and IDs in the answer's tables: cells of columns headed name / company / customer /
   * vendor / partner or "... id". Other columns (priority, amounts, dates, days) are not ERP values.
   */
  async replyTableLabels(): Promise<string[]> {
    const tableButton = this.lastReply.getByTestId(DASH_IDS.viewTable);
    if (await tableButton.isVisible()) await tableButton.click();
    return this.lastReply.locator('table').evaluateAll((tables) =>
      tables.flatMap((table) => {
        const heads = [...table.querySelectorAll('thead th, tr:first-child th')].map((th) => (th.textContent ?? '').trim());
        const columns = heads
          .map((h, i) => (/^(name|company|customer|vendor|partner)$|\bid$/i.test(h) ? i : -1))
          .filter((i) => i >= 0);
        return [...table.querySelectorAll('tbody tr')].flatMap((tr) =>
          columns.map((i) => (tr.children[i]?.textContent ?? '').trim()).filter(Boolean),
        );
      }),
    );
  }
}
