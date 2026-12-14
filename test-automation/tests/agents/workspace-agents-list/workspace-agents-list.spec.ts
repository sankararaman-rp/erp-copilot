import { test, expect, observe } from '../support/fixtures';
import { AGENTS_IDS, AGENTS_PATHS, AGENTS_TEXT, SEED_AGENTS, SEED_AGENT_LIST } from '../support/agents-config';
import { readWorkspace } from '../support/workspace';

const { acme, globex, initech } = SEED_AGENTS;
const plural = (n: number, word: string) => `${n} ${n === 1 ? word : `${word}s`}`;

test.describe('Workspace - Agents list', () => {
  // Precondition: Copilot workspace > Agents page open (as Admin).
  test.beforeEach(async ({ agentsList }) => {
    await agentsList.openAsAdmin(AGENTS_PATHS.agents);
    await agentsList.waitReady();
  });

  test.describe('Listing', () => {
    test('WA-01 - Agents page content', async ({ page, agentsList }) => {
      await agentsList.goto(AGENTS_PATHS.chat);
      await page.getByTestId(AGENTS_IDS.navAgents).click();

      await agentsList.waitReady();
      await expect(agentsList.title, 'heading').toHaveText('Agents');
      await expect(agentsList.root.locator('.page-head p'), 'description').toContainText(/one agent per client/i);
      await expect(agentsList.count, "'3 agents' count").toHaveText('3 agents');
      await expect(agentsList.newAgent, "'New agent' button").toBeVisible();
      await expect(agentsList.cards, '3 agent cards').toHaveCount(3);
    });
  });

  test.describe('Card', () => {
    test('WA-02 - Card details', async ({ page, agentsList }) => {
      const ws = await readWorkspace(page);
      for (const seed of SEED_AGENT_LIST) {
        const agent = ws.agents.find((a) => a.id === seed.id)!;
        const card = agentsList.cardById(seed.id);
        const chats = ws.chats.filter((c) => c.agentId === seed.id).length;

        await expect(card.locator('.avatar').first(), `${seed.name}: initials`).toHaveText(seed.initials);
        await expect(card.getByTestId(AGENTS_IDS.cardName), 'name').toHaveText(seed.name);
        await expect(card.getByTestId(AGENTS_IDS.cardClient), 'client').toHaveText(seed.client);
        await expect(card.getByTestId(AGENTS_IDS.cardDescription), 'description').toHaveText(agent.description);
        await expect(card.getByTestId(AGENTS_IDS.cardMigration), 'Source -> NetSuite').toHaveText(new RegExp(`${seed.source}\\s*${seed.target}`));
        await expect(card.getByTestId(AGENTS_IDS.cardDocs), 'documents').toHaveText(plural(seed.docs, 'document'));
        await expect(card.getByTestId(AGENTS_IDS.cardChats), 'chats').toHaveText(plural(chats, 'chat'));
        await expect(card, 'response style').toContainText(agent.tone === 'detailed' ? 'Detailed' : 'Concise');
        await expect(card.getByTestId(AGENTS_IDS.cardPin), 'star').toHaveAttribute('aria-pressed', String(seed.pinned));
      }
    });

    test('WA-03 - Singular / plural labels', async ({ page, agentsList }) => {
      const ws = await readWorkspace(page);

      await expect(agentsList.cardById(acme.id).getByTestId(AGENTS_IDS.cardDocs)).toHaveText('5 documents');
      await expect(agentsList.cardById(globex.id).getByTestId(AGENTS_IDS.cardDocs), "'1 document'").toHaveText('1 document');
      await expect(agentsList.cardById(initech.id).getByTestId(AGENTS_IDS.cardDocs), "'0 documents'").toHaveText('0 documents');
      for (const seed of SEED_AGENT_LIST) {
        const n = ws.chats.filter((c) => c.agentId === seed.id).length;
        await expect(agentsList.cardById(seed.id).getByTestId(AGENTS_IDS.cardChats), `${seed.name}: chats label`).toHaveText(plural(n, 'chat'));
      }
      await expect(agentsList.count).toHaveText('3 agents');

      await agentsList.search.fill('Initech');
      await expect(agentsList.count, "'1 agent' when one").toHaveText('1 agent');
    });
  });

  test.describe('Search', () => {
    test('WA-04 - Search by agent name', async ({ agentsList }) => {
      for (const query of ['acme', 'ACME']) {
        await agentsList.search.fill(query);
        expect(await agentsList.cardNames(), `"${query}": case-insensitive match`).toEqual([acme.name]);
        await expect(agentsList.count, 'count label updates').toHaveText('1 agent');
      }
      await agentsList.search.fill('Retail');
      expect(await agentsList.cardNames(), '"Retail": partial match').toEqual([globex.name]);
    });

    test('WA-05 - Search by client name', async ({ agentsList }) => {
      await agentsList.search.fill('Initech');

      expect(await agentsList.cardNames(), 'only Initech card shown').toEqual([initech.name]);
    });

    test('WA-06 - Search with no match', async ({ agentsList }) => {
      await agentsList.search.fill('xyz123');

      await expect(agentsList.cards).toHaveCount(0);
      await expect(agentsList.empty, "'No agents found' message").toContainText(AGENTS_TEXT.noAgentsMatch);
      await expect(agentsList.count, 'count 0').toHaveText('0 agents');
      observe(`'Create a new agent' card while nothing matches: ${(await agentsList.newAgentCard.count()) ? 'shown' : 'hidden'}.`);
    });

    test('WA-07 - Search with spaces / special characters', async ({ agentsList, pageErrors, dialogs }) => {
      await agentsList.search.fill('  acme  ');
      expect(await agentsList.cardNames(), 'spaces trimmed').toEqual([acme.name]);

      for (const query of ['%', "'", '<script>']) {
        await agentsList.search.fill(query);
        await expect(agentsList.cards, `"${query}" treated literally (no match)`).toHaveCount(0);
        await expect(agentsList.search).toHaveValue(query);
      }
      expect(pageErrors, 'no error').toEqual([]);
      expect(dialogs, 'no script runs').toEqual([]);
    });

    test('WA-08 - Clear search', async ({ agentsList }) => {
      await agentsList.search.fill('acme');
      await expect(agentsList.cards).toHaveCount(1);

      await agentsList.search.fill('');

      await expect(agentsList.cards, 'all agents shown again').toHaveCount(3);
      await expect(agentsList.count).toHaveText('3 agents');
    });
  });

  test.describe('Filter', () => {
    test('WA-09 - Source system filter', async ({ agentsList }) => {
      const expected: Record<string, string[]> = {
        'Zoho Books': [acme.name],
        'Tally ERP': [initech.name],
        'QuickBooks Online': [globex.name],
      };
      for (const [source, names] of Object.entries(expected)) {
        await agentsList.filterSource(source);
        expect((await agentsList.cardNames()).sort(), `${source} -> ${names.join(', ')}`).toEqual(names);
      }
      await agentsList.filterSource('All source systems');
      await expect(agentsList.cards, 'All -> all 3').toHaveCount(3);
    });

    test('WA-10 - Search + filter combined', async ({ agentsList }) => {
      await agentsList.filterSource('Zoho Books');
      await agentsList.search.fill('Globex');

      await expect(agentsList.cards, 'no results (Globex is QuickBooks)').toHaveCount(0);
      await expect(agentsList.empty, 'message shown').toContainText(AGENTS_TEXT.noAgentsMatch);
    });
  });

  test.describe('Sort', () => {
    test('WA-11 - Sort options', async ({ agentsList }) => {
      await agentsList.sortBy('Newest first');
      expect(await agentsList.cardNames(), 'Newest first: Initech, Globex, Acme').toEqual([initech.name, globex.name, acme.name]);

      await agentsList.sortBy('Oldest first');
      expect(await agentsList.cardNames(), 'Oldest first reverses').toEqual([acme.name, globex.name, initech.name]);

      await agentsList.sortBy('Name A–Z');
      const names = await agentsList.cardNames();
      expect(names, 'name sort alphabetical').toEqual([...names].sort((a, b) => a.localeCompare(b)));
    });
  });

  test.describe('Pin', () => {
    test('WA-12 - Star on card pins agent', async ({ agentsList, agentDetail }) => {
      const star = agentsList.cardById(globex.id).getByTestId(AGENTS_IDS.cardPin);

      await star.click();

      await expect(star, 'star fills').toHaveAttribute('aria-pressed', 'true');
      expect(await agentsList.pinnedNames(), 'Globex in sidebar Pinned').toContain(globex.name);
      await agentDetail.open(globex.id);
      await expect(agentDetail.pin, "detail page shows 'Pinned'").toHaveText(/Pinned/);
    });
  });

  test.describe('Chat & Manage', () => {
    test('WA-13 - Chat button on card', async ({ page, agentsList }) => {
      await agentsList.cardById(globex.id).getByTestId(AGENTS_IDS.cardChat).click();

      await expect(page, 'new chat opens').toHaveURL(/#new$/);
      await expect(page.getByTestId(AGENTS_IDS.selectedAgent), 'with Globex agent').toHaveText(globex.name);
      await expect(page.getByTestId(AGENTS_IDS.composer)).toBeVisible();
    });

    test('WA-14 - Manage button opens agent detail', async ({ page, agentsList, agentDetail }) => {
      await agentsList.cardById(globex.id).getByTestId(AGENTS_IDS.cardManage).click();

      await expect(page, "same page as admin 'Open'").toHaveURL(/#agent-globex$/);
      await agentDetail.waitReady();
      await expect(agentDetail.title).toHaveText(globex.name);
    });
  });

  test.describe('Duplicate', () => {
    test('WA-15 - Duplicate an agent', async ({ page, agentsList, adminAgents }) => {
      const before = await readWorkspace(page);
      const original = before.agents.find((a) => a.id === globex.id)!;

      await agentsList.cardById(globex.id).getByTestId(AGENTS_IDS.cardDuplicate).click();

      await expect(agentsList.toast(AGENTS_TEXT.agentDuplicated)).toBeVisible();
      await expect(agentsList.count, 'count 3 -> 4').toHaveText('4 agents');
      const after = await readWorkspace(page);
      const copy = after.agents.find((a) => !before.agents.some((b) => b.id === a.id))!;
      expect(copy, 'new agent').toBeTruthy();
      expect(copy.name, 'copy name').toMatch(/globex retail copilot/i);
      expect(copy.name).not.toBe(original.name);
      for (const field of ['client', 'source', 'target', 'instructions', 'tone', 'description'] as const) {
        expect(copy[field], `same ${field}`).toBe(original[field]);
      }
      expect(copy.starters, 'same starters').toEqual(original.starters);
      const copiedDocs = after.docs.filter((d) => d.agentId === copy.id).length;
      observe(`Documents copied: ${copiedDocs} of ${before.docs.filter((d) => d.agentId === globex.id).length}.`);

      await adminAgents.open();
      expect((await adminAgents.rowFor(copy.name)).owner, 'Owner = current user').toBe(agentsList.adminName);
    });

    test('WA-16 - Duplicate twice', async ({ page, agentsList }) => {
      const duplicate = agentsList.cardById(globex.id).getByTestId(AGENTS_IDS.cardDuplicate);

      await duplicate.click();
      await expect(agentsList.count).toHaveText('4 agents');
      await duplicate.click();
      await expect(agentsList.count).toHaveText('5 agents');

      const names = (await readWorkspace(page)).agents.map((a) => a.name.toLowerCase());
      expect(new Set(names).size, `both copies have unique names (${names.join(' | ')})`).toBe(names.length);
    });
  });

  test.describe('Delete', () => {
    test('WA-17 - Delete from card', async ({ agentsList, adminAgents }) => {
      await agentsList.cardById(initech.id).getByTestId(AGENTS_IDS.cardDelete).click();
      await expect(agentsList.confirmModal).toBeVisible();
      await agentsList.confirmButton.click();

      await expect(agentsList.cardById(initech.id), 'card removed').toHaveCount(0);
      await adminAgents.open();
      await expect(adminAgents.row(initech.name), 'admin Agents table no longer shows it').toHaveCount(0);
    });
  });

  test.describe('Create', () => {
    test("WA-18 - 'New agent' and 'Create a new agent' card", async ({ page, agentsList }) => {
      await agentsList.newAgent.click();
      await expect(agentsList.builder, "'New agent' opens the create form").toBeVisible();
      const viaButton = await page.getByTestId(AGENTS_IDS.builderForm).locator('input, select, textarea').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')));

      await page.getByTestId(AGENTS_IDS.builderCancel).click();
      await agentsList.waitReady();

      await agentsList.newAgentCard.click();
      await expect(agentsList.builder, "'Create a new agent' card opens the create form").toBeVisible();
      const viaCard = await page.getByTestId(AGENTS_IDS.builderForm).locator('input, select, textarea').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')));
      expect(viaCard, 'both open the same form').toEqual(viaButton);
    });

    test('WA-19 - Create agent with required fields empty', async ({ page, agentsList }) => {
      const before = (await readWorkspace(page)).agents.length;

      await agentsList.newAgent.click();
      await expect(agentsList.builder).toBeVisible();
      await page.getByTestId(AGENTS_IDS.clientInput).fill('PW Client Without Agent Name');
      await page.getByTestId(AGENTS_IDS.sourceSelect).selectOption({ label: 'Zoho Books' });
      await page.getByTestId(AGENTS_IDS.builderNext).click();

      await expect(page.getByTestId(AGENTS_IDS.nameError), 'validation error').toHaveText(AGENTS_TEXT.required);
      await expect(agentsList.builder, 'stays on the form').toBeVisible();
      expect((await readWorkspace(page)).agents, 'agent not created').toHaveLength(before);
    });
  });
});
