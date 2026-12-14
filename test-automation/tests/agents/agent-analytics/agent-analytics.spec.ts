import { test, expect, observe, askAgent } from '../support/fixtures';
import { AGENTS_IDS, AGENTS_PATHS, AGENTS_TEXT, AGENTS_TIMEOUTS, SEED_AGENTS } from '../support/agents-config';
import { rateAnswer, type AgentDetailPage } from '../support/agents.page';

const { acme, initech } = SEED_AGENTS;

/** Analytics numbers: questions, helpful and not helpful. */
async function analytics(agentDetail: AgentDetailPage, agentId: string) {
  await agentDetail.open(agentId, 'analytics');
  const total = Number((await agentDetail.anTotal.innerText()).trim());
  return { total, ...(await agentDetail.upDown()) };
}

const helpfulPercent = (up: number, down: number) => (up + down ? `${Math.round((up / (up + down)) * 100)}%` : null);

test.describe('Agent detail - Analytics', () => {
  // Precondition: Acme opened via Admin console > Agents > Open.
  test.beforeEach(async ({ adminAgents, agentDetail }) => {
    agentDetail.session = await adminAgents.openAsAdmin(AGENTS_PATHS.adminAgents);
    await adminAgents.waitReady();
    await adminAgents.openButton(acme.name).click();
    await agentDetail.waitReady();
  });

  test.describe('View', () => {
    test('AN-01 - Analytics loads', async ({ agentDetail, pageErrors }) => {
      await agentDetail.selectTab('analytics');

      for (const metric of [agentDetail.anTotal, agentDetail.anAnswered, agentDetail.anGaps, agentDetail.anUpDown]) {
        await expect(metric, 'metric loads').toHaveText(/^\d+( \/ \d+)?$/);
      }
      await expect(agentDetail.anChart, 'chart loads').toBeVisible();
      await expect(agentDetail.anBars, '7 days in the chart').toHaveCount(7);
      await expect(agentDetail.page.getByTestId(AGENTS_IDS.anTopDocs)).toBeVisible();
      expect(await agentDetail.root.innerText(), 'no broken values').not.toMatch(AGENTS_TEXT.brokenValue);
      expect(pageErrors, 'without errors').toEqual([]);
    });
  });

  test.describe('Accuracy', () => {
    test('AN-02 - Analytics matches Overview', async ({ agentDetail }) => {
      const overview = {
        questions: await agentDetail.statNumber(AGENTS_IDS.statQuestions),
        helpful: (await agentDetail.stat(AGENTS_IDS.statHelpful).innerText()).trim(),
      };

      const an = await analytics(agentDetail, acme.id);

      expect(an.total, 'questions answered match').toBe(overview.questions);
      expect(helpfulPercent(an.up, an.down) ?? '–', 'helpful % matches').toBe(overview.helpful.replace('—', '–'));
      observe('Analytics has no Chats card; chats were compared in OV-03 / AP-06.');
    });

    test('AN-03 - Analytics updates after activity', async ({ page, agentDetail, chat }) => {
      const before = await analytics(agentDetail, acme.id);

      // 1. Ask a question and rate it
      await askAgent(agentDetail, chat, acme.id, 'Which NetSuite account is used for petty cash?');
      await rateAnswer(page, 0, 'up');

      // 2. Reopen Analytics
      const after = await analytics(agentDetail, acme.id);
      expect(after.total, 'questions +1').toBe(before.total + 1);
      expect(after.up, 'helpful +1').toBe(before.up + 1);
      const today = agentDetail.anBars.last();
      await expect(today, "today's bar counts the question").not.toContainText(/^0/);
    });

    test('AN-04 - Changing a rating updates %', async ({ page, agentDetail, chat }) => {
      const before = await analytics(agentDetail, acme.id);
      await askAgent(agentDetail, chat, acme.id, 'Who approves vendor bills above 50,000 USD?');

      // 1. Rate answer helpful, 2. change to not helpful
      await rateAnswer(page, 0, 'up');
      await rateAnswer(page, 0, 'down');
      await expect(chat.lastReply.getByTestId(AGENTS_IDS.thumbsUp), 'helpful no longer selected').toHaveAttribute('aria-pressed', 'false');

      const after = await analytics(agentDetail, acme.id);
      expect(after.up, 'not counted as helpful').toBe(before.up);
      expect(after.down, 'counted once, as not helpful').toBe(before.down + 1);
      await agentDetail.selectTab('overview');
      await expect(agentDetail.stat(AGENTS_IDS.statHelpful), '% recalculated').toHaveText(helpfulPercent(after.up, after.down)!);
    });
  });

  test.describe('Filter', () => {
    test('AN-05 - Date range filter', async ({ agentDetail }) => {
      await agentDetail.selectTab('analytics');

      const range = agentDetail.root.getByLabel(/date range|period|range/i).or(agentDetail.root.locator('select').filter({ hasText: /last 7 days/i }));
      await expect(range.first(), 'date range filter').toBeVisible({ timeout: 3_000 });
      await range.first().selectOption({ label: 'Last 7 days' });
      await expect(agentDetail.anBars, 'data limited to the last 7 days').toHaveCount(7);
    });

    test('AN-06 - Invalid date range', async ({ agentDetail }) => {
      await agentDetail.selectTab('analytics');
      const from = agentDetail.root.getByLabel(/^from/i);
      const to = agentDetail.root.getByLabel(/^to/i);
      await expect(from, "'From' date").toBeVisible({ timeout: 3_000 });

      const year = new Date().getFullYear();
      await from.fill(`${year}-12-10`);
      await to.fill(`${year}-12-01`);
      await to.blur();

      const error = agentDetail.root.getByText(/after|before|invalid|must be/i);
      const blocked = (await from.getAttribute('max')) !== null || (await to.getAttribute('min')) !== null;
      expect((await error.count()) > 0 || blocked, 'validation error or not allowed').toBe(true);
    });
  });

  test.describe('Empty state', () => {
    test('AN-07 - Analytics with no activity', async ({ agentDetail }) => {
      await agentDetail.open(initech.id, 'analytics');

      await expect(agentDetail.anTotal).toHaveText('0');
      await expect(agentDetail.anUpDown).toHaveText('0 / 0');
      await expect(agentDetail.anBars, 'chart still drawn').toHaveCount(7);
      for (const bar of await agentDetail.anBars.all()) await expect(bar.locator('b'), 'every day 0').toHaveText('0');
      await expect(agentDetail.page.getByTestId(AGENTS_IDS.anTopDocs), 'empty state').toContainText(/no citations/i);
      expect(await agentDetail.root.innerText(), 'no NaN').not.toMatch(AGENTS_TEXT.brokenValue);
      await expect(agentDetail.anChart).toBeVisible({ timeout: AGENTS_TIMEOUTS.ui });
    });
  });
});
