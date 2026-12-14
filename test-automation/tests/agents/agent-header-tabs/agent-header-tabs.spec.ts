import { test, expect, observe, askInOpenChat } from '../support/fixtures';
import { adminSession, signIn } from '../../dashboard/support/admin-api';
import { AGENTS_IDS, AGENTS_PATHS, AGENTS_TEXT, AGENTS_TIMEOUTS, SEED_AGENTS, VIEWPORT_WIDTHS } from '../support/agents-config';
import { readWorkspace, savedPinned } from '../support/workspace';
import { contrastRatio, overlaps, pageOverflowX, trackConsoleErrors } from '../support/ui-checks';

const { acme, globex, initech } = SEED_AGENTS;

test.describe('Agent detail - Header & tabs', () => {
  // Precondition: Acme Manufacturing Copilot opened via Admin console > Agents > Open.
  test.beforeEach(async ({ adminAgents, agentDetail }) => {
    agentDetail.session = await adminAgents.openAsAdmin(AGENTS_PATHS.adminAgents);
    await adminAgents.waitReady();
    await adminAgents.openButton(acme.name).click();
    await agentDetail.waitReady();
  });

  test.describe('Header', () => {
    test('AD-01 - Header shows correct agent info', async ({ agentDetail }) => {
      await expect(agentDetail.avatar, "avatar 'AM'").toHaveText(acme.initials);
      await expect(agentDetail.title).toHaveText(acme.name);
      await expect(agentDetail.subtitle).toHaveText(`${acme.client} · ${acme.source} to ${acme.target}`);

      // ... and they match Configuration
      await agentDetail.selectTab('config');
      await expect(agentDetail.nameInput).toHaveValue(acme.name);
      await expect(agentDetail.clientInput).toHaveValue(acme.client);
      expect(await agentDetail.sourceSelect.inputValue()).toBe(acme.source);
      expect(await agentDetail.targetSelect.inputValue()).toBe(acme.target);
    });
  });

  test.describe('Navigation', () => {
    test("AD-02 - '< Agents' back link", async ({ page, agentDetail, agentsList }) => {
      await agentDetail.back.click();

      await expect(page).toHaveURL(/#agents$/);
      await agentsList.waitReady();
      await expect(agentsList.title).toHaveText('Agents');
    });

    test('AD-03 - Default tab is Overview', async ({ agentDetail }) => {
      await expect(agentDetail.tabs.overview, 'Overview tab active').toHaveAttribute('aria-selected', 'true');
      for (const tab of ['knowledge', 'config', 'analytics'] as const) {
        await expect(agentDetail.tabs[tab]).toHaveAttribute('aria-selected', 'false');
      }
      const underlined = await agentDetail.tabs.overview.evaluate((el) => {
        const s = getComputedStyle(el);
        const after = getComputedStyle(el, '::after');
        return parseFloat(s.borderBottomWidth) > 0 || parseFloat(after.height) > 0 || s.boxShadow !== 'none' || s.textDecorationLine.includes('underline');
      });
      expect(underlined, 'active tab is underlined').toBe(true);
      await expect(agentDetail.stats, 'Overview content shown').toBeVisible();
      await expect(agentDetail.instructions).toBeVisible();
    });

    test("AD-24 - In-app back/forward arrows", async ({ page, agentDetail, agentsList }) => {
      // 1. Agents > Acme > Knowledge
      await agentsList.open();
      await agentsList.cardById(acme.id).getByTestId(AGENTS_IDS.cardManage).click();
      await agentDetail.waitReady();
      await agentDetail.selectTab('knowledge');
      await expect(page).toHaveURL(/#agent-acme-knowledge$/);

      // 2. '<' and '>' at the top of the sidebar
      await agentDetail.navBack.click();
      await expect(page, "'<' goes back to Acme").toHaveURL(/#agent-acme$/);
      await agentDetail.navBack.click();
      await expect(page, "'<' goes back to Agents").toHaveURL(/#agents$/);
      await agentDetail.navForward.click();
      await expect(page, "'>' goes forward to Acme").toHaveURL(/#agent-acme$/);
      await agentDetail.navForward.click();
      await expect(page, "'>' goes forward to Knowledge").toHaveURL(/#agent-acme-knowledge$/);
      await expect(agentDetail.tabs.knowledge).toHaveAttribute('aria-selected', 'true');
    });
  });

  test.describe('Pin', () => {
    test('AD-04 - Unpin a pinned agent', async ({ agentDetail, agentsList }) => {
      await expect(agentDetail.pin, 'Acme is pinned').toHaveText(/Pinned/);

      await agentDetail.pin.click();

      await expect(agentDetail.pin, "unpinned state ('Pin')").toHaveText(/^\s*Pin\s*$/);
      await expect(agentDetail.pin, 'empty star').toHaveAttribute('aria-pressed', 'false');
      expect(await agentDetail.pinnedNames(), "removed from sidebar 'Pinned'").not.toContain(acme.name);
      await agentsList.open();
      await expect(agentsList.cardById(acme.id).getByTestId(AGENTS_IDS.cardPin), 'card star becomes outline').toHaveAttribute('aria-pressed', 'false');
    });

    test('AD-05 - Pin an unpinned agent', async ({ agentDetail, agentsList }) => {
      await agentDetail.open(globex.id);
      await expect(agentDetail.pin).toHaveText(/^\s*Pin\s*$/);

      await agentDetail.pin.click();

      await expect(agentDetail.pin, "'Pinned'").toHaveText(/Pinned/);
      await expect(agentDetail.pin, 'filled star').toHaveAttribute('aria-pressed', 'true');
      expect(await agentDetail.pinnedNames(), "Globex under sidebar 'Pinned'").toContain(globex.name);
      await agentsList.open();
      await expect(agentsList.cardById(globex.id).getByTestId(AGENTS_IDS.cardPin), 'star filled on card').toHaveAttribute('aria-pressed', 'true');
    });

    test('AD-06 - Pin state persists', async ({ page, agentDetail }) => {
      // 1. Toggle pin (Acme: pinned -> unpinned)
      await agentDetail.pin.click();
      await expect(agentDetail.pin).toHaveAttribute('aria-pressed', 'false');

      // 2. Refresh
      await agentDetail.reload();
      await agentDetail.waitReady();
      await expect(agentDetail.pin, 'same after refresh').toHaveAttribute('aria-pressed', 'false');

      // 3. Log out and log in
      await agentDetail.goto(AGENTS_PATHS.adminAgents);
      await page.getByTestId(AGENTS_IDS.adminLogout).click();
      await expect(agentDetail.loginEmail).toBeVisible({ timeout: AGENTS_TIMEOUTS.ready });
      await agentDetail.signInAgain(await adminSession(), AGENTS_PATHS.agent(acme.id));
      await agentDetail.waitReady();
      await expect(agentDetail.pin, 'same after log out / log in').toHaveAttribute('aria-pressed', 'false');
      expect(await agentDetail.pinnedNames()).not.toContain(acme.name);
    });

    test('AD-07 - Pin state is in sync across screens', async ({ agentDetail, agentsList }) => {
      await agentDetail.open(globex.id);
      // 1. Pin on detail page
      await agentDetail.pin.click();
      await expect(agentDetail.pin).toHaveAttribute('aria-pressed', 'true');
      expect(await agentDetail.pinnedNames()).toContain(globex.name);

      // 2-3. Agents list: card star shows pinned; unpin with it
      await agentsList.open();
      const star = agentsList.cardById(globex.id).getByTestId(AGENTS_IDS.cardPin);
      await expect(star, 'card star agrees').toHaveAttribute('aria-pressed', 'true');
      await star.click();
      await expect(star).toHaveAttribute('aria-pressed', 'false');
      expect(await agentsList.pinnedNames(), 'sidebar agrees').not.toContain(globex.name);

      // 4. Return to detail page
      await agentDetail.open(globex.id);
      await expect(agentDetail.pin, 'detail button agrees').toHaveAttribute('aria-pressed', 'false');
      expect(await agentDetail.pinnedNames()).not.toContain(globex.name);
    });

    test('AD-08 - Pin multiple agents', async ({ page, agentDetail }) => {
      for (const agent of [acme, globex, initech]) {
        await agentDetail.open(agent.id);
        if ((await agentDetail.pin.getAttribute('aria-pressed')) !== 'true') await agentDetail.pin.click();
        await expect(agentDetail.pin).toHaveAttribute('aria-pressed', 'true');
      }

      const pinned = await agentDetail.pinnedNames();
      expect([...pinned].sort(), 'all three listed').toEqual([acme.name, globex.name, initech.name].sort());
      expect(new Set(pinned).size, 'no duplicates').toBe(pinned.length);
      await agentDetail.reload();
      expect(await agentDetail.pinnedNames(), 'defined (stable) order').toEqual(pinned);
      expect(page.url()).toContain('#agent-');
    });

    test('AD-09 - Rapid pin/unpin clicks', async ({ page, agentDetail, pageErrors }) => {
      const initial = (await agentDetail.pin.getAttribute('aria-pressed')) === 'true';

      for (let i = 0; i < 5; i++) await agentDetail.pin.click();

      const expected = String(!initial); // odd number of clicks
      await expect(agentDetail.pin, 'final state matches last click').toHaveAttribute('aria-pressed', expected);
      expect(await savedPinned(page, acme.id), 'saved state agrees').toBe(!initial);
      const pinned = await agentDetail.pinnedNames();
      expect(new Set(pinned).size, 'no duplicate entries in Pinned').toBe(pinned.length);
      expect(pageErrors, 'no error').toEqual([]);
    });

    test('AD-10 - Pin when network fails', async ({ page, agentDetail }) => {
      const before = await agentDetail.pin.getAttribute('aria-pressed');
      await page.context().setOffline(true);
      try {
        await agentDetail.pin.click();
        await page.waitForTimeout(1_000);
      } finally {
        await page.context().setOffline(false);
      }

      const after = await agentDetail.pin.getAttribute('aria-pressed');
      if (after === before) {
        await expect(agentDetail.toast(AGENTS_TEXT.offline), 'error shown').toBeVisible();
      } else {
        expect(await savedPinned(page, acme.id), 'button and saved state agree').toBe(after === 'true');
        observe('Pins are saved in the browser, so pinning works offline (no server call that could fail).');
      }
    });

    test('AD-11 - Pin is per user', async ({ page, agentDetail, temp }) => {
      // 1. ERP Admin pins Globex
      await agentDetail.open(globex.id);
      await agentDetail.pin.click();
      await expect(agentDetail.pin).toHaveAttribute('aria-pressed', 'true');

      // 2. Another admin ("Aisha Admin") logs in on the same browser
      const other = await temp.create({ tag: 'pin-user', name: 'PW Auto Second Admin', role: 'admin' });
      await agentDetail.goto(AGENTS_PATHS.adminAgents);
      await page.getByTestId(AGENTS_IDS.adminLogout).click();
      await expect(agentDetail.loginEmail).toBeVisible({ timeout: AGENTS_TIMEOUTS.ready });
      await agentDetail.signInAgain(await signIn(other), AGENTS_PATHS.agent(globex.id));
      await agentDetail.waitReady();

      await expect(agentDetail.pin, 'Globex not pinned for the other user').toHaveAttribute('aria-pressed', 'false');
      expect(await agentDetail.pinnedNames()).not.toContain(globex.name);
    });
  });

  test.describe('Start chat', () => {
    test('AD-12 - Start chat from agent page', async ({ page, agentDetail, chat }) => {
      await agentDetail.startChat.click();

      await expect(page).toHaveURL(/#new$/);
      await expect(page.getByTestId(AGENTS_IDS.selectedAgent), 'Acme agent selected').toHaveText(acme.name);
      await expect(chat.composer, 'message box focused').toBeFocused({ timeout: AGENTS_TIMEOUTS.ui });
    });

    test('AD-13 - First message creates chat entry', async ({ page, agentDetail, chat }) => {
      const question = "What's the mapping for Zoho tax codes to NetSuite?";
      const chatsBefore = await agentDetail.statNumber(AGENTS_IDS.statChats);

      await agentDetail.startChat.click();
      const answer = await askInOpenChat(chat, question);

      expect(answer, 'answer shown').not.toBe('');
      const chatId = page.url().match(/#chat-([a-z0-9]+)/)?.[1];
      expect(chatId, 'chat opened').toBeTruthy();
      await expect(page.locator(`[data-testid="${AGENTS_IDS.chatItem}"][data-chat-id="${chatId}"]`), "listed in sidebar 'Chats'").toBeVisible();

      await agentDetail.open(acme.id);
      await expect(agentDetail.recentChats.locator(`a[href="#chat-${chatId}"]`), "listed in Overview 'Recent chats'").toBeVisible();
      await expect(agentDetail.stat(AGENTS_IDS.statChats), 'Chats count +1').toHaveText(String(chatsBefore + 1));
    });

    test('AD-14 - Start chat on agent with no documents', async ({ agentDetail, chat, pageErrors }) => {
      await agentDetail.open(initech.id);
      await expect(agentDetail.stat(AGENTS_IDS.statDocs)).toHaveText('0');

      await agentDetail.startChat.click();
      const answer = await askInOpenChat(chat, 'Who approves vendor bills?');

      expect(answer, 'agent says no knowledge/documents are available').toMatch(AGENTS_TEXT.noAnswer);
      expect(answer, 'does not answer from another agent').not.toMatch(/CFO|AP manager|finance controller/i);
      expect(pageErrors, 'no crash').toEqual([]);
    });

    test('AD-15 - Start chat and leave without messaging', async ({ page, agentDetail }) => {
      const before = (await readWorkspace(page)).chats.filter((c) => c.agentId === acme.id).length;
      const recentBefore = await agentDetail.recentChatLinks().count();

      await agentDetail.startChat.click();
      await expect(page).toHaveURL(/#new$/);
      await page.goBack();
      await agentDetail.waitReady();

      expect((await readWorkspace(page)).chats.filter((c) => c.agentId === acme.id), 'no empty chat saved').toHaveLength(before);
      await expect(agentDetail.recentChatLinks(), 'Recent chats unchanged').toHaveCount(recentBefore);
      await expect(agentDetail.stat(AGENTS_IDS.statChats), 'Chats count unchanged').toHaveText(String(before));
    });

    test('AD-16 - Double-click Start chat', async ({ page, agentDetail, chat }) => {
      const before = (await readWorkspace(page)).chats.length;

      await agentDetail.startChat.dblclick();
      await expect(chat.composer).toBeVisible({ timeout: AGENTS_TIMEOUTS.ui });
      await askInOpenChat(chat, 'Which NetSuite account is used for petty cash?');

      expect((await readWorkspace(page)).chats.length, 'only one chat is created').toBe(before + 1);
    });
  });

  test.describe('Tabs', () => {
    test('AD-17 - Switch between all tabs', async ({ page, agentDetail }) => {
      const consoleErrors = trackConsoleErrors(page);
      const content = {
        knowledge: agentDetail.docTable.or(agentDetail.emptyDocs),
        config: agentDetail.configForm,
        analytics: agentDetail.anChart,
        overview: agentDetail.stats,
      };

      for (const tab of ['knowledge', 'config', 'analytics', 'overview'] as const) {
        await agentDetail.selectTab(tab);
        await expect(content[tab], `${tab} content loads`).toBeVisible();
        for (const other of ['overview', 'knowledge', 'config', 'analytics'] as const) {
          if (other !== tab) await expect(agentDetail.tabs[other], `active underline moved off ${other}`).toHaveAttribute('aria-selected', 'false');
        }
      }
      expect(consoleErrors, 'no console errors').toEqual([]);
    });

    test('AD-18 - Knowledge tab badge count', async ({ agentDetail, adminAgents }) => {
      const badge = (await agentDetail.kbCount.innerText()).trim();
      expect(badge, 'Badge = 5').toBe(String(acme.docs));
      await expect(agentDetail.stat(AGENTS_IDS.statDocs), "Overview 'Documents' card").toHaveText(badge);

      await adminAgents.open();
      expect((await adminAgents.rowFor(acme.name)).documents, 'admin Documents column').toBe(badge);
    });

    test('AD-19 - Refresh keeps agent and tab', async ({ page, agentDetail }) => {
      await agentDetail.selectTab('config');
      await expect(page).toHaveURL(/#agent-acme-config$/);

      await agentDetail.reload();

      await agentDetail.waitReady();
      await expect(agentDetail.title, 'same agent reloads').toHaveText(acme.name);
      await expect(agentDetail.tabs.config, 'same tab').toHaveAttribute('aria-selected', 'true');
      await expect(agentDetail.configForm).toBeVisible();
    });
  });

  test.describe('URL', () => {
    test('AD-20 - Invalid agent id in URL', async ({ page, agentDetail, pageErrors }) => {
      for (const id of ['abc123', 'deleted0']) {
        await agentDetail.goto(AGENTS_PATHS.agent(id));

        await expect(agentDetail.notFound, `${id}: not-found page`).toBeVisible({ timeout: AGENTS_TIMEOUTS.ui });
        await expect(agentDetail.notFound).toContainText(AGENTS_TEXT.agentNotFound);
        await expect(agentDetail.notFound.locator('a[href="#agents"]'), 'link to Agents list').toBeVisible();
      }
      expect(pageErrors, 'no crash').toEqual([]);
      expect(page.url()).toContain('#agent-deleted0');
    });
  });

  test.describe('UI', () => {
    test('AD-21 - Tab bar scroll control', async ({ page, agentDetail }) => {
      // Only scroll arrows next to the tab bar (Pin / Start chat share the same parent).
      const scrollButtons = agentDetail.tabList
        .locator('xpath=..')
        .getByRole('button', { name: /scroll|previous|next|more tabs/i })
        .filter({ visible: true });
      const overflow = () => agentDetail.tabList.evaluate((el) => el.scrollWidth - el.clientWidth);

      // All tabs fit: no scroll control
      await page.setViewportSize({ width: 1366, height: 900 });
      expect(await overflow(), 'tabs fit at 1366 px').toBeLessThanOrEqual(1);
      await expect(scrollButtons, 'no scroll arrows when all tabs fit').toHaveCount(0);

      // Narrow window: every tab still reachable
      await page.setViewportSize({ width: 360, height: 800 });
      for (const tab of ['analytics', 'config', 'knowledge', 'overview'] as const) {
        await agentDetail.tabs[tab].scrollIntoViewIfNeeded();
        await expect(agentDetail.tabs[tab], `${tab} reachable when tabs overflow`).toBeInViewport();
        await agentDetail.selectTab(tab);
      }
    });

    test('AD-22 - Responsive layout', async ({ page, agentDetail }) => {
      for (const width of VIEWPORT_WIDTHS) {
        await page.setViewportSize({ width, height: 900 });
        await agentDetail.open(acme.id);

        const title = (await agentDetail.title.boundingBox())!;
        for (const [label, button] of [['Pinned', agentDetail.pin], ['Start chat', agentDetail.startChat]] as const) {
          expect(overlaps(title, (await button.boundingBox())!), `${width}px: ${label} does not overlap the title`).toBe(false);
        }
        expect(await pageOverflowX(page), `${width}px: no horizontal page overflow (stat cards wrap)`).toBeLessThanOrEqual(1);
        const statBoxes = await agentDetail.stats.locator('.stat').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().right));
        for (const right of statBoxes) expect(right, `${width}px: stat card inside the window`).toBeLessThanOrEqual(width + 1);

        const instructions = (await agentDetail.instructions.locator('xpath=ancestor::section[1]').boundingBox())!;
        const recent = (await agentDetail.recentChats.locator('xpath=ancestor::section[1]').boundingBox())!;
        expect(overlaps(instructions, recent), `${width}px: Instructions and Recent chats do not overlap`).toBe(false);
        if (width <= 768) expect(recent.y, `${width}px: Recent chats stacks below Instructions`).toBeGreaterThanOrEqual(instructions.y + instructions.height - 1);
      }
    });

    test('AD-23 - Theme toggle on agent page', async ({ agentDetail }) => {
      const before = await agentDetail.theme();
      const checks = {
        title: agentDetail.title,
        'stat card': agentDetail.stat(AGENTS_IDS.statDocs),
        chip: agentDetail.starterChips.first(),
        instructions: agentDetail.instructions,
      };

      let previous = before;
      for (const round of [1, 2]) {
        await agentDetail.themeButton.click();
        await expect.poll(() => agentDetail.theme(), `theme switches (round ${round})`).not.toBe(previous);
        const theme = await agentDetail.theme();
        previous = theme;
        for (const [label, el] of Object.entries(checks)) {
          expect(await contrastRatio(el), `${theme}: ${label} readable`).toBeGreaterThanOrEqual(4.5);
        }
      }
      expect(await agentDetail.theme(), 'back to the first theme').toBe(before);
    });
  });
});
