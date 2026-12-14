import { test, expect, observe, openSecondTab, askAgent } from '../support/fixtures';
import { AGENTS_IDS, AGENTS_PATHS, AGENTS_TEXT, AGENTS_TIMEOUTS, LIMITS, SEED_AGENTS } from '../support/agents-config';
import { AgentDetailPage } from '../support/agents.page';
import { agentState, readWorkspace } from '../support/workspace';

const { acme, globex } = SEED_AGENTS;

test.describe('Agent detail - Configuration', () => {
  // Precondition: Acme opened via Admin console > Agents > Open; Configuration tab.
  test.beforeEach(async ({ adminAgents, agentDetail }) => {
    agentDetail.session = await adminAgents.openAsAdmin(AGENTS_PATHS.adminAgents);
    await adminAgents.waitReady();
    await adminAgents.openButton(acme.name).click();
    await agentDetail.waitReady();
    await agentDetail.selectTab('config');
  });

  test.describe('View', () => {
    test('CF-01 - Configuration shows saved values', async ({ page, agentDetail }) => {
      const saved = (await agentState(page, acme.id))!;

      await expect(agentDetail.nameInput, 'name').toHaveValue(saved.name);
      await expect(agentDetail.clientInput, 'client').toHaveValue(saved.client);
      await expect(agentDetail.descriptionInput, 'description').toHaveValue(saved.description);
      expect(await agentDetail.sourceSelect.inputValue(), 'source system').toBe(saved.source);
      expect(await agentDetail.targetSelect.inputValue(), 'target system').toBe(saved.target);
      await expect(agentDetail.instructionsInput, 'instructions').toHaveValue(saved.instructions);
      await expect(saved.tone === 'detailed' ? agentDetail.toneDetailed : agentDetail.toneConcise, 'response style').toBeChecked();
      for (const [i, starter] of saved.starters.entries()) {
        await expect(agentDetail.starterInput(i + 1), `starter ${i + 1}`).toHaveValue(starter);
      }
    });
  });

  test.describe('Edit', () => {
    test('CF-02 - Edit agent name', async ({ agentDetail, agentsList, adminAgents }) => {
      const newName = 'Acme Mfg Copilot';

      await agentDetail.nameInput.fill(newName);
      await agentDetail.saveOk();

      await expect(agentDetail.title, 'header').toHaveText(newName);
      expect(await agentDetail.pinnedNames(), 'sidebar Pinned').toContain(newName);
      await agentsList.open();
      await expect(agentsList.cardById(acme.id).getByTestId(AGENTS_IDS.cardName), 'Agents card').toHaveText(newName);
      await adminAgents.open();
      await expect(adminAgents.row(newName), 'admin table').toHaveCount(1);
    });

    test('CF-03 - Edit client name', async ({ agentDetail, adminAgents }) => {
      const client = 'Acme Manufacturing Ltd';

      await agentDetail.clientInput.fill(client);
      await agentDetail.saveOk();

      await expect(agentDetail.subtitle, 'subtitle').toContainText(`${client} ·`);
      await adminAgents.open();
      expect((await adminAgents.rowFor(acme.name)).client, 'admin Client column').toBe(client);
    });

    test('CF-04 - Change source system', async ({ agentDetail, agentsList }) => {
      await agentDetail.sourceSelect.selectOption({ label: 'Tally ERP' });
      await agentDetail.saveOk();

      await expect(agentDetail.subtitle).toContainText('Tally ERP to NetSuite');
      await agentsList.open();
      await agentsList.filterSource('Tally ERP');
      await expect(agentsList.cardById(acme.id), "agent appears under the 'Tally ERP' filter").toBeVisible();
    });

    test('CF-05 - Edit instructions', async ({ agentDetail, chat }) => {
      const updated = `${await agentDetail.instructionsInput.inputValue()} Always answer in a table.`;

      await agentDetail.instructionsInput.fill(updated);
      await agentDetail.saveOk();

      await agentDetail.selectTab('overview');
      await expect(agentDetail.instructions, 'Overview shows new instructions').toHaveText(updated);
      await askAgent(agentDetail, chat, acme.id, 'Which NetSuite account is used for petty cash?');
      await expect.soft(chat.lastReply.locator('table'), 'answer follows them (a table)').not.toHaveCount(0);
    });

    test('CF-06 - Change response style', async ({ agentDetail, agentsList, chat }) => {
      const question = 'How does this client handle intercompany transfers?';
      const concise = await askAgent(agentDetail, chat, acme.id, question);

      await agentDetail.open(acme.id, 'config');
      await agentDetail.toneDetailed.check();
      await agentDetail.saveOk();

      await agentsList.open();
      await expect(agentsList.cardById(acme.id), 'card label updates').toContainText('Detailed');
      const detailed = await askAgent(agentDetail, chat, acme.id, question);
      test.info().annotations.push({ type: 'answer length', description: `concise ${concise.length}, detailed ${detailed.length}` });
      expect.soft(detailed.length, 'answer is more detailed').toBeGreaterThan(concise.length);
    });
  });

  test.describe('Starters', () => {
    test('CF-07 - Add a conversation starter', async ({ agentDetail }) => {
      const starter = 'What is the fiscal year start?';
      await agentDetail.open(globex.id, 'config'); // Globex has 3 of 4 starters

      await agentDetail.starterInput(4).fill(starter);
      await agentDetail.saveOk();

      await agentDetail.selectTab('overview');
      await expect(agentDetail.starterChips.filter({ hasText: starter }), 'new chip appears on Overview').toHaveCount(1);
    });

    test('CF-08 - Edit / delete / reorder starters', async ({ agentDetail }) => {
      const edited = 'How are intercompany transfers recorded in NetSuite?';

      await agentDetail.starterInput(1).fill(edited); // 1. edit
      await agentDetail.starterInput(2).fill(''); // 2. delete
      const reorder = await agentDetail.page.locator('[data-action*="starter"][data-action*="move"], [aria-label*="Move" i]').count();
      if (!reorder) observe('Starters cannot be reordered (no move controls).');
      await agentDetail.saveOk(); // 4. save

      await agentDetail.selectTab('overview');
      expect(await agentDetail.starterTexts(), 'Overview reflects changes in the same order').toEqual([edited, acme.starters[2], acme.starters[3]]);
    });

    test('CF-13 - Empty starter', async ({ agentDetail }) => {
      await agentDetail.open(globex.id, 'config');

      await agentDetail.starterInput(4).fill('   ');
      await agentDetail.saveOk();

      await agentDetail.selectTab('overview');
      const chips = await agentDetail.starterTexts();
      expect(chips, 'blank starter not saved').toEqual([...globex.starters]);
      expect((await agentState(agentDetail.page, globex.id))!.starters.every((s) => s.trim() !== '')).toBe(true);
    });

    test('CF-14 - Maximum number of starters', async ({ page, agentDetail }) => {
      for (let n = 1; n <= LIMITS.startersMax; n++) await expect(agentDetail.starterInput(n)).toBeVisible();

      await expect(agentDetail.starterInput(LIMITS.startersMax + 1), 'no more than 4 starters').toHaveCount(0);
      const add = agentDetail.configForm.getByRole('button', { name: /add starter/i });
      if (await add.count()) await expect(add, 'Add disabled at the limit').toBeDisabled();
      await expect(agentDetail.configForm.getByText(/up to 4/i), 'message about the limit').toBeVisible();
      expect(page.url()).toContain('-config');
    });
  });

  test.describe('Validation', () => {
    test('CF-09 - Empty agent name', async ({ page, agentDetail }) => {
      await agentDetail.nameInput.fill('');
      await agentDetail.save();

      await expect(agentDetail.nameError, 'required-field error').toHaveText(AGENTS_TEXT.required);
      await expect(agentDetail.title, 'save blocked').toHaveText(acme.name);
      expect((await agentState(page, acme.id))!.name).toBe(acme.name);
    });

    test('CF-10 - Whitespace-only name', async ({ page, agentDetail }) => {
      await agentDetail.nameInput.fill('    ');
      await agentDetail.save();

      await expect(agentDetail.nameError, 'rejected as empty').toHaveText(AGENTS_TEXT.required);
      expect((await agentState(page, acme.id))!.name).toBe(acme.name);
    });

    test('CF-11 - Name above max length', async ({ page, agentDetail }) => {
      const long = 'N'.repeat(256);

      await agentDetail.nameInput.fill(long);
      const typed = await agentDetail.nameInput.inputValue();
      await agentDetail.save();

      const error = (await agentDetail.nameError.innerText()).trim();
      expect(error !== '' || typed.length < long.length, `length error or input stops at the limit (typed ${typed.length}, error "${error}")`).toBe(true);
      const saved = (await agentState(page, acme.id))!.name;
      expect(saved.length, `saved name is within the ${LIMITS.nameMax}-character limit`).toBeLessThanOrEqual(LIMITS.nameMax);
    });

    test('CF-12 - Duplicate agent name', async ({ page, agentDetail }) => {
      await agentDetail.nameInput.fill(globex.name);
      await agentDetail.save();

      const blocked = await agentDetail.nameError.filter({ hasText: AGENTS_TEXT.duplicateName }).isVisible();
      const names = (await readWorkspace(page)).agents.map((a) => a.name);
      if (blocked) {
        expect(names.filter((n) => n === globex.name), 'duplicate not saved').toHaveLength(1);
        observe('Rule: agent names must be unique (case-insensitive); the duplicate name was rejected.');
      } else {
        observe('Rule: duplicate agent names are allowed; confirm this with the requirement.');
      }
    });
  });

  test.describe('Unsaved', () => {
    test('CF-15 - Leave page with unsaved changes', async ({ agentDetail }) => {
      const edit = 'Acme Unsaved Edit Copilot';
      await agentDetail.nameInput.fill(edit);

      await agentDetail.tabs.overview.click();

      const warning = agentDetail.confirmModal.or(agentDetail.page.getByRole('dialog').filter({ hasText: /unsaved|discard|leave/i }));
      await expect(warning, 'unsaved-changes warning').toBeVisible({ timeout: 3_000 });
      await warning.getByRole('button', { name: /stay|cancel|keep/i }).first().click();
      await expect(agentDetail.nameInput, 'choosing to stay keeps edits').toHaveValue(edit);
    });

    test('CF-16 - Cancel / discard changes', async ({ page, agentDetail }) => {
      const saved = (await agentState(page, acme.id))!;
      await agentDetail.nameInput.fill('Acme Discard Me Copilot');
      await agentDetail.clientInput.fill('Discard Me Client');
      await agentDetail.instructionsInput.fill('These instructions should be thrown away by Discard.');

      await agentDetail.discardButton.click();

      await expect(agentDetail.toast(AGENTS_TEXT.changesDiscarded)).toBeVisible();
      await expect(agentDetail.nameInput, 'fields revert to saved values').toHaveValue(saved.name);
      await expect(agentDetail.clientInput).toHaveValue(saved.client);
      await expect(agentDetail.instructionsInput).toHaveValue(saved.instructions);
    });
  });

  test.describe('Save', () => {
    test('CF-17 - Save fails (network/API error)', async ({ page, agentDetail }) => {
      const name = 'Acme Offline Edit Copilot';
      const client = 'Acme Offline Client';

      await page.context().setOffline(true);
      try {
        await agentDetail.nameInput.fill(name);
        await agentDetail.clientInput.fill(client);
        await agentDetail.save();
        await page.waitForTimeout(1_000);
      } finally {
        await page.context().setOffline(false);
      }

      const saved = (await agentState(page, acme.id))!;
      const all = saved.name === name && saved.client === client;
      const none = saved.name === acme.name && saved.client === acme.client;
      expect(all || none, `nothing partially saved (name "${saved.name}", client "${saved.client}")`).toBe(true);
      if (none) {
        await expect(agentDetail.toasts.getByText(AGENTS_TEXT.offline), 'error shown').toBeVisible();
        await expect(agentDetail.nameInput, 'edited values not lost').toHaveValue(name);
        await expect(agentDetail.clientInput).toHaveValue(client);
      } else {
        observe('Agents are saved in the browser, so saving works offline (no server call to fail).');
      }
    });
  });

  test.describe('Security', () => {
    test('CF-18 - XSS in description / instructions', async ({ agentDetail, agentsList, dialogs }) => {
      const payload = '<script>alert(1)</script>';

      await agentDetail.descriptionInput.fill(payload);
      await agentDetail.instructionsInput.fill(payload);
      await agentDetail.saveOk();

      await agentDetail.selectTab('overview');
      await expect(agentDetail.instructions, 'Overview: plain text').toHaveText(payload);
      await agentsList.open();
      await expect(agentsList.cardById(acme.id).getByTestId(AGENTS_IDS.cardDescription), 'Agents card: plain text').toHaveText(payload);
      expect(dialogs, 'no script runs').toEqual([]);
    });
  });

  test.describe('Concurrency', () => {
    test('CF-19 - Two admins edit same agent', async ({ page, agentDetail, pageErrors }) => {
      observe('Workspace data lives in each browser; the second admin is simulated by a second tab of the same browser.');
      const tabB = await openSecondTab(page, AGENTS_PATHS.agent(acme.id, 'config'));
      try {
        const adminB = new AgentDetailPage(tabB);
        await adminB.waitReady();

        // 1. Admin A saves a change
        await agentDetail.nameInput.fill('Acme Edited By A');
        await agentDetail.saveOk();
        // 2. Admin B saves a different change (B's form was loaded before A saved)
        await adminB.clientInput.fill('Client Edited By B');
        await adminB.save();
        const conflict = await adminB.toasts.getByText(/conflict|changed by someone|reload|out of date/i).isVisible({ timeout: 3_000 }).catch(() => false);

        await agentDetail.reload();
        const ws = await readWorkspace(page);
        const agent = ws.agents.find((a) => a.id === acme.id)!;
        expect(ws.agents, 'no agent lost or duplicated').toHaveLength(3);
        for (const field of ['name', 'client', 'source', 'target', 'instructions'] as const) {
          expect(typeof agent[field] === 'string' && agent[field].length > 0, `no data corruption: ${field}`).toBe(true);
        }
        expect(Array.isArray(agent.starters), 'starters intact').toBe(true);
        expect(conflict || agent.client === 'Client Edited By B', 'conflict warning or last save wins').toBe(true);
        test.info().annotations.push({ type: 'result', description: `name "${agent.name}", client "${agent.client}", conflict warning: ${conflict}` });
      } finally {
        await tabB.close();
      }
      expect(pageErrors).toEqual([]);
      await expect(agentDetail.title).toBeVisible({ timeout: AGENTS_TIMEOUTS.ui });
    });
  });
});
