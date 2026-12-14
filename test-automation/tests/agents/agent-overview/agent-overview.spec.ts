import { test, expect, observe, askInOpenChat } from '../support/fixtures';
import { AGENTS_IDS, AGENTS_PATHS, AGENTS_TEXT, AGENTS_TIMEOUTS, LIMITS, SEED_AGENTS } from '../support/agents-config';
import { rateAnswer } from '../support/agents.page';
import { addAgents, addChats, agentState, longText, makeAgent, makeChat, patchAgent, readWorkspace } from '../support/workspace';

const { acme, globex, initech } = SEED_AGENTS;

test.describe('Agent detail - Overview', () => {
  // Precondition: Acme Manufacturing Copilot opened via Admin console > Agents > Open.
  test.beforeEach(async ({ adminAgents, agentDetail }) => {
    agentDetail.session = await adminAgents.openAsAdmin(AGENTS_PATHS.adminAgents);
    await adminAgents.waitReady();
    await adminAgents.openButton(acme.name).click();
    await agentDetail.waitReady();
  });

  test.describe('Stats', () => {
    test('OV-01 - Documents card value', async ({ agentDetail }) => {
      const card = await agentDetail.statNumber(AGENTS_IDS.statDocs);
      expect(card, 'seed: 5').toBe(acme.docs);

      await agentDetail.selectTab('knowledge');
      await expect(agentDetail.docRows, 'card equals Knowledge tab list').toHaveCount(card);
    });

    test('OV-02 - Searchable passages updates', async ({ agentDetail }) => {
      const before = await agentDetail.statNumber(AGENTS_IDS.statPassages);
      const name = 'pw_month_end_close.md';

      // 2. Upload a document (three paragraphs -> new passages)
      await agentDetail.selectTab('knowledge');
      await agentDetail.pasteDocument(
        name,
        '# Month-end close\n\nBank reconciliations are finished by day 3.\n\nAccruals are booked by day 4 and reviewed by the controller.\n\nThe close is signed off on day 5.',
      );
      await expect(agentDetail.docRow(name)).toBeVisible({ timeout: AGENTS_TIMEOUTS.ui });
      await agentDetail.selectTab('overview');
      const afterUpload = await agentDetail.statNumber(AGENTS_IDS.statPassages);
      expect(afterUpload, 'passages increase after upload').toBeGreaterThan(before);

      // 3. Delete a document
      await agentDetail.selectTab('knowledge');
      await agentDetail.deleteDocument(name);
      await agentDetail.selectTab('overview');
      expect(await agentDetail.statNumber(AGENTS_IDS.statPassages), 'passages decrease after delete').toBe(before);
    });

    test('OV-03 - Chats card value', async ({ page, agentDetail, adminAgents }) => {
      const card = await agentDetail.statNumber(AGENTS_IDS.statChats);
      const all = (await readWorkspace(page)).chats.filter((c) => c.agentId === acme.id).length;
      expect(card, 'card counts every chat with the agent (all users)').toBe(all);

      await adminAgents.open();
      expect(Number((await adminAgents.rowFor(acme.name)).chats), 'same value in the admin table').toBe(card);
      observe('Analytics shows questions, not chats; scope of the Chats card is "all users of this browser".');
    });

    test('OV-04 - Questions answered increments', async ({ agentDetail, chat }) => {
      const before = await agentDetail.statNumber(AGENTS_IDS.statQuestions);

      await agentDetail.startChat.click();
      await askInOpenChat(chat, 'Which NetSuite account is used for petty cash?');
      await askInOpenChat(chat, 'Who approves vendor bills above 50,000 USD?');
      await agentDetail.open(acme.id);

      expect(await agentDetail.statNumber(AGENTS_IDS.statQuestions), 'Questions answered +2').toBe(before + 2);
    });

    test('OV-05 - Rated helpful % calculation', async ({ page, agentDetail }) => {
      // Fresh agent with one chat of four answers, owned by the signed-in admin.
      const agent = makeAgent({ name: 'PW Rating Agent' });
      await addAgents(page, [agent]);
      const [ratingChat] = await addChats(page, [makeChat(agent.id, agentDetail.userId, { question: 'Rating question', pairs: 4 })]);
      await agentDetail.goto(AGENTS_PATHS.chatById(ratingChat.id));
      await expect(page.getByTestId(AGENTS_IDS.assistantMessage)).toHaveCount(4, { timeout: AGENTS_TIMEOUTS.ui });

      // 1. Rate 3 answers helpful and 1 not helpful
      for (const i of [0, 1, 2]) await rateAnswer(page, i, 'up');
      await rateAnswer(page, 3, 'down');

      // 2. Check Overview
      await agentDetail.open(agent.id);
      await expect(agentDetail.stat(AGENTS_IDS.statHelpful), 'Rated helpful = 3 / 4 = 75%').toHaveText('75%');
    });

    test('OV-06 - Rated helpful with no ratings', async ({ page, agentDetail }) => {
      const agent = makeAgent({ name: 'PW Unrated Agent' });
      await addAgents(page, [agent]);
      await addChats(page, [makeChat(agent.id, agentDetail.userId, { question: 'Unrated question', pairs: 2 })]);

      await agentDetail.open(agent.id);

      const text = (await agentDetail.stat(AGENTS_IDS.statHelpful).innerText()).trim();
      expect(text, "'—' or 'No ratings yet'").toMatch(/^[–—-]$|no ratings/i);
      expect(text, 'not 0%, 100% or NaN%').not.toMatch(/%/);
    });

    test('OV-07 - New agent with zero activity', async ({ page, agentDetail }) => {
      const agent = makeAgent({ name: 'PW Fresh Agent' });
      await addAgents(page, [agent]);

      await agentDetail.open(agent.id);

      for (const id of [AGENTS_IDS.statDocs, AGENTS_IDS.statPassages, AGENTS_IDS.statChats, AGENTS_IDS.statQuestions, AGENTS_IDS.statHelpful]) {
        await expect(agentDetail.stat(id), `${id} shows 0 or '—'`).toHaveText(/^(0|[–—-])$/);
      }
      expect(await agentDetail.root.innerText(), 'no NaN/undefined/null text').not.toMatch(AGENTS_TEXT.brokenValue);
    });

    test('OV-08 - Chats count vs Recent chats consistency', async ({ agentDetail }) => {
      const chats = await agentDetail.statNumber(AGENTS_IDS.statChats);
      const listed = await agentDetail.recentChatLinks().count();
      const panel = await agentDetail.recentChats.innerText();

      test.info().annotations.push({ type: 'counts', description: `Chats card ${chats}, Recent chats ${listed}` });
      if (chats > 0) {
        const explains = /your chats|only you|chats you/i.test(panel);
        expect(
          listed === Math.min(chats, 5) || explains,
          `Chats = ${chats}: Recent chats lists them or says it shows only your chats (shows: "${panel.trim()}")`,
        ).toBe(true);
      }
    });
  });

  test.describe('Instructions', () => {
    test('OV-09 - Instructions panel shows saved instructions', async ({ agentDetail }) => {
      const overview = (await agentDetail.instructions.innerText()).trim();

      await agentDetail.selectTab('config');

      expect(overview, 'text matches Configuration exactly').toBe((await agentDetail.instructionsInput.inputValue()).trim());
    });

    test('OV-10 - Instructions update after edit', async ({ agentDetail }) => {
      await agentDetail.selectTab('config');
      const old = await agentDetail.instructionsInput.inputValue();
      const updated = `${old} Reply in bullet points.`;
      await agentDetail.instructionsInput.fill(updated);
      await agentDetail.saveOk();

      await agentDetail.selectTab('overview');

      await expect(agentDetail.instructions, 'updated instructions').toHaveText(updated);
    });

    test('OV-11 - Very long instructions', async ({ page, agentDetail }) => {
      const text = longText(3000, 'Always quote the NetSuite account number and the subsidiary for every mapping. ');
      await agentDetail.selectTab('config');
      await agentDetail.instructionsInput.fill(text);
      await agentDetail.saveOk();
      const saved = (await agentState(page, acme.id))!.instructions;
      if (saved.length < text.length) observe(`Instructions are limited to ${LIMITS.instructionsMax} characters; ${saved.length} were saved.`);

      await agentDetail.selectTab('overview');

      const card = agentDetail.instructions.locator('xpath=ancestor::section[1]');
      const fits = await agentDetail.instructions.evaluate((el) => el.scrollWidth <= el.clientWidth + 1);
      expect(fits, 'text wraps (no horizontal overflow)').toBe(true);
      const [inner, outer] = [(await agentDetail.instructions.boundingBox())!, (await card.boundingBox())!];
      expect(inner.x + inner.width, 'no overflow outside the card').toBeLessThanOrEqual(outer.x + outer.width + 1);
      const showMore = await agentDetail.page.getByRole('button', { name: /show more/i }).count();
      expect(showMore > 0 || inner.y + inner.height <= outer.y + outer.height + 1, "fits in the card or 'Show more'").toBe(true);
    });

    test('OV-12 - Empty instructions', async ({ page, agentDetail }) => {
      await patchAgent(page, acme.id, { instructions: '' });
      await agentDetail.waitReady();

      await expect(agentDetail.instructions, "placeholder like 'No instructions set'").toHaveText(/no instructions/i);
    });
  });

  test.describe('Recent chats', () => {
    test('OV-13 - Recent chats list', async ({ page, agentDetail }) => {
      const hour = 3_600_000;
      const [old, mid, recent] = await addChats(page, [
        makeChat(acme.id, agentDetail.userId, { question: 'PW oldest chat about tax codes', ageMs: 3 * hour }),
        makeChat(acme.id, agentDetail.userId, { question: 'PW middle chat about petty cash', ageMs: hour }),
        makeChat(acme.id, agentDetail.userId, { question: 'PW newest chat about vendor bills', ageMs: 10 * 60_000 }),
      ]);
      await agentDetail.waitReady();

      const links = agentDetail.recentChatLinks();
      await expect(links.nth(0), 'newest first').toHaveText(recent.title);
      await expect(links.nth(1)).toHaveText(mid.title);
      await expect(links.nth(2)).toHaveText(old.title);
      for (const row of await agentDetail.recentChats.locator(':scope > div').filter({ has: page.locator('a') }).all()) {
        await expect(row, 'each row shows a time').toContainText(/ago|just now|\d{1,2}/i);
      }

      await links.nth(0).click();

      await expect(page, 'clicking opens that chat').toHaveURL(new RegExp(`#chat-${recent.id}$`));
      await expect(page.getByTestId(AGENTS_IDS.userMessage).first()).toHaveText(recent.messages[0].text);
    });

    test('OV-14 - New chat appears in Recent chats', async ({ page, agentDetail, chat }) => {
      await addChats(page, [makeChat(acme.id, agentDetail.userId, { question: 'PW earlier chat', ageMs: 3_600_000 })]);
      await agentDetail.waitReady();

      await agentDetail.startChat.click();
      await askInOpenChat(chat, 'Which NetSuite account is used for petty cash?');
      const chatId = page.url().match(/#chat-([a-z0-9]+)/)![1];
      await agentDetail.open(acme.id);

      await expect(agentDetail.recentChatLinks().first(), 'new chat shown at top').toHaveAttribute('href', `#chat-${chatId}`);
    });

    test('OV-15 - Deleted chat removed', async ({ page, agentDetail }) => {
      const [toDelete] = await addChats(page, [makeChat(acme.id, agentDetail.userId, { question: 'PW chat to delete' })]);
      await agentDetail.waitReady();
      const chatsBefore = await agentDetail.statNumber(AGENTS_IDS.statChats);
      await expect(agentDetail.recentChats.locator(`a[href="#chat-${toDelete.id}"]`)).toBeVisible();

      // 1. Delete the chat from the sidebar
      const item = page.locator(`[data-testid="${AGENTS_IDS.chatItem}"][data-chat-id="${toDelete.id}"]`);
      await item.hover();
      await item.getByTestId(AGENTS_IDS.chatMenu).click();
      await page.getByTestId(AGENTS_IDS.menuDeleteChat).click();
      if (await agentDetail.confirmModal.isVisible()) await agentDetail.confirmButton.click();

      // 2. Return to Overview
      await agentDetail.open(acme.id);
      await expect(agentDetail.recentChats.locator(`a[href="#chat-${toDelete.id}"]`), 'removed from Recent chats').toHaveCount(0);
      await expect(agentDetail.stat(AGENTS_IDS.statChats), 'Chats card decreases').toHaveText(String(chatsBefore - 1));
    });

    test('OV-16 - No chats empty state', async ({ agentDetail }) => {
      await agentDetail.open(initech.id);
      await expect(agentDetail.stat(AGENTS_IDS.statChats)).toHaveText('0');

      await expect(agentDetail.recentChats, "'No chats yet.' shown").toContainText(AGENTS_TEXT.noChats);
    });
  });

  test.describe('Starters', () => {
    test('OV-17 - All conversation starters displayed', async ({ agentDetail }) => {
      await agentDetail.starters.scrollIntoViewIfNeeded();
      const chips = await agentDetail.starterTexts();
      expect(chips, '4 starters shown as chips').toHaveLength(4);

      await agentDetail.selectTab('config');
      const configured: string[] = [];
      for (let n = 1; n <= LIMITS.startersMax; n++) {
        const v = (await agentDetail.starterInput(n).inputValue()).trim();
        if (v) configured.push(v);
      }
      expect(chips, 'same as Configuration list').toEqual(configured);
    });

    test('OV-18 - Click a conversation starter', async ({ page, agentDetail, chat }) => {
      const question = 'How does this client handle intercompany transfers?';

      await agentDetail.starterChips.filter({ hasText: question }).click();

      await expect(page, 'new chat opens').toHaveURL(/#chat-[a-z0-9]+$/, { timeout: AGENTS_TIMEOUTS.ui });
      await expect(chat.userMessages.first(), 'question sent').toHaveText(question);
      await chat.waitForAnswer(1, AGENTS_TIMEOUTS.reply);
      const answer = await chat.replyText();
      expect(answer, 'answered from Acme documents').toMatch(/transfer order|cost plus 8|13100|21100|intercompany_process_sop/i);
    });

    test('OV-19 - Each starter works', async ({ page, agentDetail, chat }) => {
      for (const question of acme.starters) {
        await agentDetail.open(acme.id);
        await agentDetail.starterChips.filter({ hasText: question }).click();

        await expect(page, `${question}: chat opens`).toHaveURL(/#chat-[a-z0-9]+$/, { timeout: AGENTS_TIMEOUTS.ui });
        await expect(chat.userMessages.first(), 'exact question text').toHaveText(question);
        await chat.waitForAnswer(1, AGENTS_TIMEOUTS.reply);
        expect(await chat.replyText(), `${question}: answered from Acme documents`).not.toMatch(AGENTS_TEXT.noAnswer);
      }
    });

    test('OV-20 - Agent with no starters', async ({ page, agentDetail }) => {
      await patchAgent(page, initech.id, { starters: [] });
      await agentDetail.open(initech.id);

      await expect(agentDetail.starterChips).toHaveCount(0);
      const hidden = !(await agentDetail.starters.isVisible());
      expect(hidden || AGENTS_TEXT.noStarters.test(await agentDetail.starters.innerText()), 'section hidden or shows an empty message').toBe(true);
    });

    test('OV-21 - Long starter text', async ({ page, agentDetail, chat }) => {
      const starter = longText(199, 'How should the long starter text wrap inside the chip on the overview page ') + '?';
      await agentDetail.open(globex.id, 'config');
      await agentDetail.starterInput(4).fill(starter);
      await agentDetail.save();
      let shown = starter;
      if (await agentDetail.starterError(4).filter({ hasText: /\S/ }).isVisible()) {
        observe(`Starters are limited to ${LIMITS.starterMax} characters in Configuration; the 200-character starter was added to the agent directly.`);
        await patchAgent(page, globex.id, { starters: [...globex.starters, starter] });
      } else {
        shown = (await agentState(page, globex.id))!.starters.at(-1)!;
      }

      await agentDetail.open(globex.id);
      const chip = agentDetail.starterChips.filter({ hasText: shown.slice(0, 30) });
      await expect(chip, 'chip shows the full text (not cut off)').toHaveText(shown);
      const layout = await chip.evaluate((el) => ({
        clipped: el.scrollWidth > el.clientWidth + 1,
        lines: Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight || '20')),
      }));
      expect(layout.clipped, 'not cut off').toBe(false);
      expect(layout.lines, 'chip wraps text').toBeGreaterThan(1);

      await chip.click();
      await expect(page, 'still clickable').toHaveURL(/#chat-[a-z0-9]+$/, { timeout: AGENTS_TIMEOUTS.ui });
      await expect(chat.userMessages.first()).toHaveText(shown);
    });

    test('OV-22 - Special characters in starter', async ({ page, agentDetail, chat }) => {
      const starter = 'Bills > ₹5,00,000 & 18% GST?';
      await agentDetail.open(globex.id, 'config');
      await agentDetail.starterInput(4).fill(starter);
      await agentDetail.saveOk();

      await agentDetail.selectTab('overview');
      await agentDetail.starterChips.filter({ hasText: '₹5,00,000' }).click();

      await expect(page).toHaveURL(/#chat-[a-z0-9]+$/, { timeout: AGENTS_TIMEOUTS.ui });
      await expect(chat.userMessages.first(), 'question sent exactly as written').toHaveText(starter);
    });
  });

  test.describe('Layout', () => {
    test('OV-23 - Page scroll', async ({ page, agentDetail }) => {
      await page.setViewportSize({ width: 1280, height: 600 });
      await agentDetail.open(acme.id);
      const last = agentDetail.recentChats.locator('xpath=ancestor::section[1]');
      const starters = agentDetail.starters;

      // Mouse wheel over the page content
      await agentDetail.title.hover();
      for (let i = 0; i < 15; i++) await page.mouse.wheel(0, 400);
      const atBottom = () =>
        page.evaluate(() => {
          const scroller = [...document.querySelectorAll<HTMLElement>('.page, main, body, html')].find(
            (el) => el.scrollHeight > el.clientHeight + 1 && getComputedStyle(el).overflowY !== 'visible',
          );
          const el = scroller ?? (document.scrollingElement as HTMLElement);
          return el.scrollTop + el.clientHeight >= el.scrollHeight - 2;
        });
      expect(await atBottom(), 'mouse wheel reaches the bottom').toBe(true);
      await expect(starters.or(last).first(), 'content below the fold is reachable').toBeInViewport({ ratio: 0.3 });

      // Scrollbar arrows / keyboard: scroll back up and down again with the arrow keys
      await agentDetail.title.scrollIntoViewIfNeeded();
      await agentDetail.stats.click({ position: { x: 2, y: 2 } });
      for (let i = 0; i < 40; i++) await page.keyboard.press('ArrowDown');
      await last.scrollIntoViewIfNeeded();
      await expect(last, 'last card reachable').toBeInViewport({ ratio: 0.3 });
    });
  });
});
