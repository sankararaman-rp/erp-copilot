import type { Locator } from '@playwright/test';
import { test, expect, observe, openSecondTab, askAgent } from '../support/fixtures';
import { adminSession, auditAddedSince, auditMark, getUsers, updateUser } from '../../dashboard/support/admin-api';
import { gotoAdminPage } from '../../dashboard/support/admin-navigation';
import { trackServerErrors } from '../../login/support/network';
import { deleteUserByEmail } from '../../users/support/users-api';
import { AGENTS_IDS, AGENTS_PATHS, AGENTS_TEXT, AGENTS_TIMEOUTS, SEED_AGENTS, SEED_AGENT_LIST } from '../support/agents-config';
import { AdminAgentsPage, AgentDetailPage, textFile } from '../support/agents.page';
import { addAgents, agentCounts, keepAgents, longText, makeAgent, patchAgent, readWorkspace, savedPinned, setAgents } from '../support/workspace';
import {
  cellBoxes,
  contrastRatio,
  createdFormat,
  createdMatches,
  isAgentDelete,
  isAgentDeletedEvent,
  isReddish,
  overlaps,
  recordRequests,
  rgbOf,
} from '../support/ui-checks';

const { acme, globex, initech } = SEED_AGENTS;

/** Tooltip text of a cell: its own title, or the title of an element inside it ('' when none). Never waits. */
const tooltipOf = (cell: Locator) =>
  cell.evaluate((el) => el.getAttribute('title') ?? el.querySelector('[title]')?.getAttribute('title') ?? '');

// AP-07: dates are expected in the user's time zone (IST).
test.use({ timezoneId: 'Asia/Kolkata' });

test.describe('Admin - Agents panel', () => {
  test.beforeEach(async ({ adminAgents }) => {
    await adminAgents.openAsAdmin(AGENTS_PATHS.adminAgents);
    await adminAgents.waitReady();
  });

  test.describe('Navigation & layout', () => {
    test('AP-01 - Open Agents panel from the admin sidebar', async ({ page, adminAgents, pageErrors }) => {
      await adminAgents.goto(AGENTS_PATHS.adminDashboard);
      await expect(adminAgents.layout).toBeVisible({ timeout: AGENTS_TIMEOUTS.ready });

      await adminAgents.navItem.click();

      await expect(page).toHaveURL(/#admin-agents$/);
      await expect(adminAgents.navItem, 'Agents item highlighted').toHaveAttribute('aria-current', 'page');
      await expect(adminAgents.layout.getByText('Admin console', { exact: true }).first(), "breadcrumb 'Admin console'").toBeVisible();
      await expect(adminAgents.title, "heading 'Agents'").toHaveText(AGENTS_TEXT.heading);
      await expect(adminAgents.table).toBeVisible();
      await expect(adminAgents.rows, 'agents table loads').not.toHaveCount(0);
      expect(pageErrors, 'no errors').toEqual([]);
    });

    test('AP-02 - Verify table columns and order', async ({ adminAgents }) => {
      const headers = await adminAgents.headers();
      expect(headers.slice(0, 6), 'column order').toEqual(['Agent', 'Client', 'Owner', 'Documents', 'Chats', 'Created']);
      expect(headers, 'one more column for the actions').toHaveLength(7);
      for (const row of await adminAgents.readRows()) {
        expect(row.actions, `${row.name}: Open and Delete actions`).toEqual(['Open', 'Delete']);
      }
    });

    test("AP-42 - 'Open chat workspace' link", async ({ page, adminAgents }) => {
      await adminAgents.openChatWorkspace.click();

      await expect(page).toHaveURL(/#new$/, { timeout: AGENTS_TIMEOUTS.ui });
      await expect(page.getByTestId(AGENTS_IDS.composer), 'Copilot workspace opens').toBeVisible({ timeout: AGENTS_TIMEOUTS.ready });
      await expect(adminAgents.loginEmail, 'user stays logged in').toHaveCount(0);
    });

    test('AP-43 - Log out from Agents panel', async ({ page, adminAgents }) => {
      await adminAgents.logout.click();
      await expect(adminAgents.loginEmail, 'redirected to login').toBeVisible({ timeout: AGENTS_TIMEOUTS.ready });

      await page.goBack();

      await expect(adminAgents.table, 'Back does not show the Agents panel').toBeHidden({ timeout: AGENTS_TIMEOUTS.ui });
      await expect(adminAgents.loginEmail, 'still on the login page').toBeVisible();
    });
  });

  test.describe('Listing & data accuracy', () => {
    test('AP-03 - All agents in the system are listed', async ({ page, adminAgents, agentsList }) => {
      const ws = await readWorkspace(page);

      await expect(adminAgents.rows, `${ws.agents.length} rows displayed`).toHaveCount(ws.agents.length);
      expect(ws.agents.length, 'seed data: Acme, Globex, Initech').toBe(3);

      await agentsList.open();
      await expect(agentsList.count, "'3 agents' on the workspace page").toHaveText('3 agents');
      await expect(agentsList.navAgentCount, "sidebar badge '3'").toHaveText('3');
    });

    test('AP-04 - Agent avatar initials and colour', async ({ page, adminAgents, agentsList }) => {
      const rows = await adminAgents.readRows();
      expect(rows.map((r) => r.initials), 'initials from client name').toEqual(['AM', 'GR', 'IS']);
      expect(new Set(rows.map((r) => r.avatarColor)).size, 'each with a distinct colour').toBe(3);

      await agentsList.open();
      for (const [i, agent] of SEED_AGENT_LIST.entries()) {
        const avatar = agentsList.cardById(agent.id).locator('.avatar').first();
        await expect(avatar, `${agent.name}: same initials on the card`).toHaveText(rows[i].initials);
        const cardColor = await avatar.evaluate((el) => getComputedStyle(el).getPropertyValue('--c').trim() || getComputedStyle(el).backgroundColor);
        expect(cardColor, `${agent.name}: same colour on the card`).toBe(rows[i].avatarColor);
      }
      expect(page.url()).toContain('#agents');
    });

    test("AP-05 - Documents count matches agent's Knowledge", async ({ page, adminAgents, agentDetail }) => {
      const rows = await adminAgents.readRows();
      for (const agent of SEED_AGENT_LIST) {
        const row = rows.find((r) => r.name === agent.name)!;
        expect(row.documents, `${agent.name}: seed documents`).toBe(String(agent.docs));

        await agentDetail.open(agent.id, 'knowledge');
        await expect(agentDetail.docCount, `${agent.name}: Knowledge tab`).toHaveText(row.documents);
        await expect(agentDetail.docRows, `${agent.name}: Knowledge list`).toHaveCount(Number(row.documents));
        await agentDetail.selectTab('overview');
        await expect(agentDetail.stat(AGENTS_IDS.statDocs), `${agent.name}: Overview Documents card`).toHaveText(row.documents);
      }
      expect(page.url()).toContain('#agent-');
    });

    test('AP-06 - Chats count matches actual chats', async ({ page, adminAgents, agentDetail }) => {
      const rows = await adminAgents.readRows();
      for (const agent of SEED_AGENT_LIST) {
        const row = rows.find((r) => r.name === agent.name)!;
        const { chats } = await agentCounts(page, agent.id);
        expect(row.chats, `${agent.name}: chats in the workspace`).toBe(String(chats));

        await agentDetail.open(agent.id);
        await expect(agentDetail.stat(AGENTS_IDS.statChats), `${agent.name}: Overview Chats card`).toHaveText(row.chats);
        await agentDetail.selectTab('analytics');
        await expect(agentDetail.anTotal, `${agent.name}: Analytics loads`).toBeVisible();
      }
      observe('Analytics shows questions, not a chat count; the Chats column was compared with Overview and the workspace data.');
    });

    test('AP-07 - Created date is correct', async ({ page, adminAgents }) => {
      const ws = await readWorkspace(page);
      const rows = await adminAgents.readRows();

      for (const row of rows) {
        const agent = ws.agents.find((a) => a.name === row.name)!;
        expect(createdMatches(row.created, agent.createdAt), `${row.name}: "${row.created}" matches ${new Date(agent.createdAt).toISOString()}`).toBe(true);
      }
      expect(new Set(rows.map((r) => createdFormat(r.created))).size, 'same format for every row').toBe(1);
    });

    test('AP-08 - Created date for agent from a previous year', async ({ adminAgents, page }) => {
      const old = makeAgent({ name: 'PW Old Agent 2025', createdAt: new Date('2025-11-27T10:00:00+05:30').getTime() });
      await addAgents(page, [old]);
      await adminAgents.waitReady();

      const cell = adminAgents.row(old.name).getByTestId(AGENTS_IDS.adminCreated);
      const text = (await cell.innerText()).trim();
      const hover = await tooltipOf(cell);
      expect(`${text} ${hover}`, `year shown or on hover ("${text}")`).toContain('2025');
    });

    test('AP-09 - Owner shows agent creator', async ({ page, adminAgents }) => {
      const users = await getUsers();
      const ws = await readWorkspace(page);
      for (const row of await adminAgents.readRows()) {
        const agent = ws.agents.find((a) => a.name === row.name)!;
        const creator = users.find((u) => u.id === agent.ownerId);
        expect(creator, `${row.name}: creator (ownerId "${agent.ownerId}") is a real user`).toBeTruthy();
        expect(row.owner, `${row.name}: Owner is the creator's display name`).toBe(creator?.name);
      }
    });

    test('AP-10 - Owner user deleted or deactivated', async ({ page, adminAgents, agentDetail, temp }) => {
      const owner = await temp.create({ tag: 'agent-owner', name: 'PW Auto Agent Owner' });
      await patchAgent(page, globex.id, { ownerId: owner.id });
      await adminAgents.waitReady();
      await expect(adminAgents.row(globex.name).getByTestId(AGENTS_IDS.adminOwner), 'owner shown').toHaveText(owner.name);

      // 1a. Deactivate
      await updateUser(owner.id, { status: 'suspended' });
      await adminAgents.reload();
      await expect(adminAgents.row(globex.name).getByTestId(AGENTS_IDS.adminOwner), 'deactivated owner: not blank').not.toHaveText('');

      // 1b. Delete
      await deleteUserByEmail(owner.email);
      await adminAgents.reload();
      const ownerCell = adminAgents.row(globex.name).getByTestId(AGENTS_IDS.adminOwner);
      await expect(ownerCell, "fallback (e.g. 'Deleted user')").toHaveText(/deleted user|unknown|former user/i);

      await adminAgents.openButton(globex.name).click();
      await agentDetail.waitReady();
      await expect(agentDetail.title, 'agent still openable').toHaveText(globex.name);
    });

    test('AP-12 - Empty state when no agents exist', async ({ page, adminAgents, pageErrors }) => {
      await setAgents(page, []);
      await adminAgents.waitReady();

      await expect(adminAgents.rows).toHaveCount(0);
      await expect(adminAgents.empty, 'friendly empty message').toBeVisible();
      await expect(adminAgents.empty).toHaveText(AGENTS_TEXT.noAgentsAdmin);
      await expect(adminAgents.table, 'no empty table (header without rows)').toHaveCount(0);
      expect(pageErrors, 'no console error').toEqual([]);
    });

    test('AP-13 - Very long agent and client names', async ({ page, adminAgents }) => {
      const name = longText(150);
      const client = longText(150, 'Long client name for layout checks ');
      await addAgents(page, [makeAgent({ name, client })]);
      await adminAgents.waitReady();

      const row = adminAgents.row(name.slice(0, 40));
      await expect(row).toHaveCount(1);
      const boxes = await cellBoxes(row);
      for (let i = 0; i + 1 < boxes.length; i++) {
        expect(overlaps(boxes[i], boxes[i + 1]), `columns ${i + 1} and ${i + 2} do not overlap`).toBe(false);
      }
      const nameCell = row.locator('td.name');
      const wraps = await nameCell.evaluate((el) => {
        const s = getComputedStyle(el);
        return s.textOverflow === 'ellipsis' || s.whiteSpace !== 'nowrap';
      });
      expect(wraps, 'text truncates with ellipsis or wraps').toBe(true);
      expect(await tooltipOf(nameCell), 'full name visible on hover (tooltip)').toBe(name);
    });

    test('AP-14 - Special characters and Unicode in names', async ({ page, adminAgents, dialogs }) => {
      const name = `Müller & Söhne <GmbH> 'Test' ₹`;
      await addAgents(page, [makeAgent({ name, client: name })]);
      await adminAgents.waitReady();

      const row = (await adminAgents.readRows()).find((r) => r.name === name);
      expect(row, 'name displays exactly as entered').toBeTruthy();
      expect(row?.client, 'client displays exactly as entered').toBe(name);
      await expect(adminAgents.table.locator('gmbh'), 'HTML is not rendered').toHaveCount(0);
      expect(dialogs, 'no script executed').toEqual([]);
    });

    test('AP-15 - Large number of agents', async ({ page, adminAgents }) => {
      const many = Array.from({ length: 200 }, (_, i) => makeAgent({ name: `PW Bulk Agent ${String(i + 1).padStart(3, '0')}` }));
      await addAgents(page, many);

      const started = Date.now();
      await adminAgents.reload();
      await expect(adminAgents.rows).toHaveCount(203);
      const loadMs = Date.now() - started;

      const last = adminAgents.row('PW Bulk Agent 200');
      await last.scrollIntoViewIfNeeded();
      await expect(last, 'last agent reachable by scrolling').toBeInViewport();
      await expect(last.getByTestId(AGENTS_IDS.adminOpen), 'last row actions usable').toBeEnabled();
      await page.evaluate(() => window.scrollTo(0, 0));
      await expect(adminAgents.navItem, 'header / navigation remains usable').toBeVisible();
      test.info().annotations.push({ type: 'load time (203 agents)', description: `${loadMs} ms` });
      expect(loadMs, `loads within acceptable time (${AGENTS_TIMEOUTS.loadBudget * 3} ms)`).toBeLessThan(AGENTS_TIMEOUTS.loadBudget * 3);
    });
  });

  test.describe('Sorting', () => {
    test('AP-11 - Default row order', async ({ page, adminAgents }) => {
      const ws = await readWorkspace(page);
      const created = (names: string[]) => names.map((n) => ws.agents.find((a) => a.name === n)!.createdAt);
      const first = (await adminAgents.readRows()).map((r) => r.name);

      const times = created(first);
      const asc = times.every((t, i) => i === 0 || t >= times[i - 1]);
      const desc = times.every((t, i) => i === 0 || t <= times[i - 1]);
      expect(asc || desc, `rows follow Created order (${first.join(', ')})`).toBe(true);

      for (let i = 0; i < 2; i++) {
        await adminAgents.reload();
        expect((await adminAgents.readRows()).map((r) => r.name), `same order after reload ${i + 1}`).toEqual(first);
      }
    });
  });

  test.describe('Sync', () => {
    test('AP-16 - New agent appears in admin table', async ({ adminAgents, agentsList }) => {
      const values = {
        name: 'QA Test Copilot',
        client: 'QA Test Client',
        source: 'Zoho Books',
        instructions: 'Answer only from the QA test documents and quote values exactly.',
      };
      await agentsList.createAgent(values);

      await adminAgents.open();
      const row = await adminAgents.rowFor(values.name);
      expect(row.client, 'client').toBe(values.client);
      expect(row.owner, 'Owner = creator').toBe(adminAgents.adminName);
      expect(row.documents, 'Documents 0').toBe('0');
      expect(row.chats, 'Chats 0').toBe('0');
      expect(row.created, 'Created = today').toMatch(/^(just now|\d+ min ago|\d+ h ago)$/i);
    });

    test('AP-17 - Counts update after activity', async ({ adminAgents, agentDetail, chat }) => {
      const before = await adminAgents.rowFor(globex.name);

      // 1. Upload 1 document to Globex
      await agentDetail.open(globex.id, 'knowledge');
      await agentDetail.upload([textFile('globex_payment_terms.txt', 'Globex payment terms: Net 45 for wholesale customers, Net 30 for retail.')]);
      await expect(agentDetail.toast(AGENTS_TEXT.uploaded)).toBeVisible({ timeout: AGENTS_TIMEOUTS.ui });
      // 2. Start 1 chat with Globex
      await askAgent(agentDetail, chat, globex.id, 'What are the payment terms for wholesale customers?');
      // 3. Reload Agents panel
      await adminAgents.open();

      const after = await adminAgents.rowFor(globex.name);
      expect(Number(after.documents), 'Documents +1').toBe(Number(before.documents) + 1);
      expect(Number(after.chats), 'Chats +1').toBe(Number(before.chats) + 1);
    });
  });

  test.describe('Open', () => {
    test('AP-18 - Open an agent from the admin table', async ({ page, adminAgents, agentDetail }) => {
      await adminAgents.openButton(acme.name).click();

      await agentDetail.waitReady();
      await expect(page).toHaveURL(/#agent-acme$/);
      await expect(agentDetail.title).toHaveText(acme.name);
      await expect(agentDetail.subtitle).toContainText(acme.client);
      await expect(agentDetail.subtitle).toContainText('Zoho Books to NetSuite');
      await expect(agentDetail.tabs.overview, 'Overview tab selected').toHaveAttribute('aria-selected', 'true');
    });

    test("AP-19 - Open each agent shows its own data", async ({ page, adminAgents, agentDetail }) => {
      for (const agent of SEED_AGENT_LIST) {
        await adminAgents.openButton(agent.name).click();
        await agentDetail.waitReady();
        await expect(agentDetail.title, 'own name').toHaveText(agent.name);
        await expect(agentDetail.subtitle, 'own client and source').toContainText(`${agent.client} · ${agent.source} to ${agent.target}`);
        await expect(agentDetail.stat(AGENTS_IDS.statDocs), 'own documents').toHaveText(String(agent.docs));
        await expect(agentDetail.starterChips, 'own starters').toHaveText([...agent.starters]);
        await page.goBack();
        await adminAgents.waitReady();
      }
    });

    test('AP-20 - Click on agent name / row', async ({ page, adminAgents }) => {
      const before = page.url();

      await adminAgents.nameCell(globex.name).click();
      await page.waitForTimeout(500);

      await expect(adminAgents.confirmModal, 'never triggers Delete').toHaveCount(0);
      const after = page.url();
      expect(after === before || after.includes('#agent-globex'), `opens the agent or does nothing (${after})`).toBe(true);
      expect((await readWorkspace(page)).agents.some((a) => a.id === globex.id), 'agent not deleted').toBe(true);
    });

    test('AP-21 - Browser Back after Open', async ({ page, adminAgents, agentDetail }) => {
      await adminAgents.openButton(acme.name).click();
      await agentDetail.waitReady();

      await page.goBack();

      await expect(page).toHaveURL(/#admin-agents$/);
      await adminAgents.waitReady();
      await expect(adminAgents.rows, 'table loaded').toHaveCount(3);
    });

    test('AP-22 - Open in new tab', async ({ page, adminAgents }) => {
      const [tab] = await Promise.all([
        page.context().waitForEvent('page'),
        adminAgents.openButton(acme.name).click({ modifiers: ['ControlOrMeta'] }),
      ]);
      try {
        await tab.waitForLoadState();
        expect(tab.url(), 'URL contains agent id').toContain('#agent-acme');
        const detail = new AgentDetailPage(tab);
        await detail.waitForApp();
        await expect(detail.title, 'correct agent').toHaveText(acme.name, { timeout: AGENTS_TIMEOUTS.ready });
      } finally {
        await tab.close();
      }
    });

    test('AP-23 - Open an agent already deleted in another tab', async ({ page, adminAgents, pageErrors }) => {
      const tab2 = await openSecondTab(page, AGENTS_PATHS.adminAgents);
      try {
        const second = new AdminAgentsPage(tab2);
        await second.waitReady();
        // 1. Tab 2: delete Globex
        await second.deleteAgent(globex.name);
        await expect(second.row(globex.name)).toHaveCount(0);
      } finally {
        await tab2.close();
      }

      // 2. Tab 1 (not refreshed): click Open on Globex.
      // The app now syncs open tabs, so the stale row may already be gone; then open its link directly.
      const synced = await adminAgents
        .row(globex.name)
        .waitFor({ state: 'detached', timeout: 5_000 })
        .then(() => true, () => false);
      if (synced) {
        observe('Tab 1 removed Globex from its table as soon as tab 2 deleted it; its Open link was then followed directly.');
        await page.evaluate((id) => (location.hash = `#agent-${id}`), globex.id);
      } else {
        await adminAgents.openButton(globex.name).click();
      }

      await expect(adminAgents.notFound, "'Agent not found' message").toBeVisible({ timeout: AGENTS_TIMEOUTS.ui });
      await expect(adminAgents.notFound).toContainText(AGENTS_TEXT.agentNotFound);
      await expect(adminAgents.notFound.locator('a[href^="#"]').first(), 'link back').toBeVisible();
      expect(pageErrors, 'no crash').toEqual([]);
    });

    test('AP-24 - Double-click Open rapidly', async ({ page, adminAgents, agentDetail, pageErrors }) => {
      const serverErrors = trackServerErrors(page);
      const historyBefore = await adminAgents.historyLength();

      await adminAgents.openButton(acme.name).dblclick();

      await agentDetail.waitReady();
      await expect(agentDetail.title).toHaveText(acme.name);
      expect(await adminAgents.historyLength(), 'single navigation').toBeLessThanOrEqual(historyBefore + 1);
      expect(serverErrors, 'no failing API calls').toEqual([]);
      expect(pageErrors, 'no errors').toEqual([]);
    });

    test('AP-25 - Open when API/network fails', async ({ page, adminAgents, agentDetail }) => {
      await page.context().setOffline(true);
      try {
        await adminAgents.openButton(acme.name).click();
        await expect(agentDetail.title.or(adminAgents.toast(AGENTS_TEXT.offline)), 'agent page or a clear error').toBeVisible({
          timeout: AGENTS_TIMEOUTS.ui,
        });
        await expect(adminAgents.loadingDatabase, 'no infinite loader').toHaveCount(0);
      } finally {
        await page.context().setOffline(false);
      }
      observe('Agents are stored in the browser, so Open needs no API call; offline it should still open the agent.');

      await agentDetail.open(acme.id);
      await expect(agentDetail.title, 'works after network restored').toHaveText(acme.name);
    });
  });

  test.describe('Delete', () => {
    test('AP-26 - Delete shows confirmation dialog', async ({ page, adminAgents }) => {
      await adminAgents.deleteButton(initech.name).click();

      await expect(adminAgents.confirmModal, 'confirmation dialog').toBeVisible();
      await expect(adminAgents.confirmMessage, 'shows agent name').toContainText(initech.name);
      await expect(adminAgents.confirmMessage, 'warning').toContainText(AGENTS_TEXT.deleteWarning);
      await expect(adminAgents.confirmCancel).toHaveText('Cancel');
      await expect(adminAgents.confirmButton).toHaveText(/delete|confirm/i);
      expect((await readWorkspace(page)).agents.some((a) => a.id === initech.id), 'nothing deleted yet').toBe(true);
      await adminAgents.confirmCancel.click();
    });

    test('AP-27 - Confirm delete removes the agent', async ({ adminAgents, agentsList }) => {
      await adminAgents.deleteAgent(initech.name);

      await expect(adminAgents.toast(AGENTS_TEXT.agentDeleted), 'success message').toBeVisible();
      await expect(adminAgents.row(initech.name), 'row removed').toHaveCount(0);
      await agentsList.open();
      await expect(agentsList.card(initech.name), 'workspace Agents page no longer shows it').toHaveCount(0);
      await expect(agentsList.navAgentCount, 'sidebar badge 3 -> 2').toHaveText('2');
    });

    test('AP-28 - Cancel delete keeps the agent', async ({ page, adminAgents }) => {
      const deletes = recordRequests(page, isAgentDelete);

      await adminAgents.deleteButton(globex.name).click();
      await adminAgents.confirmCancel.click();

      await expect(adminAgents.confirmModal, 'dialog closes').toBeHidden();
      await expect(adminAgents.row(globex.name), 'row still present').toHaveCount(1);
      expect(deletes.list, 'no DELETE request sent').toEqual([]);
      expect((await readWorkspace(page)).agents.some((a) => a.id === globex.id)).toBe(true);
    });

    test('AP-29 - Close dialog with Esc / outside click', async ({ page, adminAgents }) => {
      // Esc
      await adminAgents.deleteButton(globex.name).click();
      await expect(adminAgents.confirmModal).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(adminAgents.confirmModal, 'Esc closes the dialog').toBeHidden();

      // Outside click
      await adminAgents.deleteButton(globex.name).click();
      await expect(adminAgents.confirmModal).toBeVisible();
      await page.locator('[data-overlay]').click({ position: { x: 5, y: 5 } });
      await expect(adminAgents.confirmModal, 'outside click closes the dialog').toBeHidden();

      await expect(adminAgents.row(globex.name), 'agent not deleted').toHaveCount(1);
      expect((await readWorkspace(page)).agents.some((a) => a.id === globex.id)).toBe(true);
    });

    test('AP-30 - Delete persists after refresh and re-login', async ({ adminAgents, agentsList }) => {
      await adminAgents.deleteAgent(globex.name);
      await expect(adminAgents.row(globex.name)).toHaveCount(0);

      // 2. Refresh
      await adminAgents.reload();
      await expect(adminAgents.row(globex.name), 'not back after refresh').toHaveCount(0);

      // 3. Log out and log in
      await adminAgents.logout.click();
      await expect(adminAgents.loginEmail).toBeVisible({ timeout: AGENTS_TIMEOUTS.ready });
      await adminAgents.signInAgain(await adminSession(), AGENTS_PATHS.adminAgents);
      await adminAgents.waitReady();
      await expect(adminAgents.row(globex.name), 'not back after re-login').toHaveCount(0);
      await agentsList.open();
      await expect(agentsList.card(globex.name), 'not on the workspace Agents page').toHaveCount(0);
      expect(await agentsList.pinnedNames(), 'not in Pinned').not.toContain(globex.name);
    });

    test('AP-31 - Delete agent with documents and chats', async ({ page, adminAgents }) => {
      const ws = await readWorkspace(page);
      const oldChat = ws.chats.find((c) => c.agentId === acme.id);
      expect(oldChat, 'Acme has a chat to try afterwards').toBeTruthy();

      // 1. Delete Acme
      await adminAgents.deleteAgent(acme.name);
      await expect(adminAgents.row(acme.name)).toHaveCount(0);

      const after = await agentCounts(page, acme.id);
      expect(after, 'no orphaned documents, chats or schedules').toEqual({ docs: 0, chats: 0, schedules: 0 });

      // 2. Old chat URL
      await adminAgents.goto(AGENTS_PATHS.chatById(oldChat!.id));
      await expect(adminAgents.notFound.or(adminAgents.accessDenied), "old chat URL shows 'not found'").toBeVisible({
        timeout: AGENTS_TIMEOUTS.ui,
      });

      // 3. Knowledge page
      await adminAgents.goto(AGENTS_PATHS.knowledge);
      await expect(page.getByTestId(AGENTS_IDS.docRow).filter({ hasText: acme.client }), 'no Acme documents on Knowledge').toHaveCount(0);
    });

    test('AP-32 - Delete agent with 0 documents and 0 chats', async ({ page, adminAgents, pageErrors }) => {
      expect(await agentCounts(page, initech.id)).toMatchObject({ docs: 0, chats: 0 });

      await adminAgents.deleteAgent(initech.name);

      await expect(adminAgents.toast(AGENTS_TEXT.agentDeleted), 'deleted successfully').toBeVisible();
      await expect(adminAgents.row(initech.name)).toHaveCount(0);
      await expect(adminAgents.toasts.getByText(/error|failed/i)).toHaveCount(0);
      expect(pageErrors, 'without errors').toEqual([]);
    });

    test('AP-33 - Delete a pinned agent', async ({ page, adminAgents, agentsList }) => {
      expect(await savedPinned(page, acme.id), 'Acme pinned').toBe(true);

      await adminAgents.deleteAgent(acme.name);
      // Wait for the delete to finish before leaving the page, or navigating away can cut it off.
      await expect(adminAgents.row(acme.name), 'row removed from admin table').toHaveCount(0);
      await expect(adminAgents.toast(AGENTS_TEXT.agentDeleted), 'deleted successfully').toBeVisible();
      await agentsList.open();

      await expect
        .poll(() => agentsList.pinnedNames(), { message: "removed from sidebar 'Pinned'", timeout: AGENTS_TIMEOUTS.ui })
        .not.toContain(acme.name);
      await expect(agentsList.card(acme.name), 'removed from agent cards').toHaveCount(0);
    });

    test('AP-34 - Delete is recorded in Audit log', async ({ page, adminAgents }) => {
      const mark = await auditMark();
      const startedAt = Date.now();

      await adminAgents.deleteAgent(globex.name);

      await expect
        .poll(async () => (await auditAddedSince(mark)).find((a) => a.action === 'agent_deleted' && a.detail.includes(globex.name)), {
          message: 'audit entry for the deletion',
          timeout: AGENTS_TIMEOUTS.ui,
        })
        .toBeTruthy();
      const entry = (await auditAddedSince(mark)).find((a) => a.action === 'agent_deleted' && a.detail.includes(globex.name))!;
      expect(entry.actor.toLowerCase(), 'user who deleted').toBe(adminAgents.session!.user.email.toLowerCase());
      expect(entry.ts, 'timestamp').toBeGreaterThanOrEqual(startedAt - 60_000);

      await gotoAdminPage(page, AGENTS_PATHS.adminAudit);
      const auditRow = page.getByTestId(AGENTS_IDS.auditTable).locator('tbody tr').filter({ hasText: globex.name }).first();
      await expect(auditRow, 'entry on Admin console > Audit log').toBeVisible({ timeout: AGENTS_TIMEOUTS.ready });
      await expect(auditRow, 'shows the action').toContainText(/agent.?deleted|deleted agent/i);
      await expect(auditRow, 'shows the user').toContainText(new RegExp(`${adminAgents.adminName}|${adminAgents.session!.user.email}`, 'i'));
    });

    test('AP-35 - Double-click Confirm', async ({ page, adminAgents }) => {
      const events = recordRequests(page, isAgentDeletedEvent);

      await adminAgents.deleteButton(globex.name).click();
      await adminAgents.confirmButton.dblclick();
      await page.waitForTimeout(2_000); // let a second request arrive, if any

      await expect(adminAgents.row(globex.name)).toHaveCount(0);
      expect(events.list, 'only one delete is sent').toHaveLength(1);
      await expect(adminAgents.toasts.getByText(/not found|error|failed/i), "no second 'not found' toast").toHaveCount(0);
    });

    test('AP-36 - Delete agent already deleted elsewhere', async ({ page, adminAgents }) => {
      // Tab 1 clicks Delete first, so it still shows Globex when tab 2 deletes it
      // (the app now removes deleted agents from other tabs' tables straight away).
      await adminAgents.deleteButton(globex.name).click();
      await expect(adminAgents.confirmModal).toBeVisible();

      const tab2 = await openSecondTab(page, AGENTS_PATHS.adminAgents);
      try {
        const second = new AdminAgentsPage(tab2);
        await second.waitReady();
        await second.deleteAgent(globex.name);
        await expect(second.row(globex.name)).toHaveCount(0);
      } finally {
        await tab2.close();
      }

      // Tab 1: confirm the delete of the agent that is already gone
      await page.bringToFront();
      if (await adminAgents.confirmModal.isVisible()) await adminAgents.confirmButton.click();
      else observe('Tab 1 closed its delete dialog when Globex was deleted in tab 2.');

      await expect(adminAgents.toast(AGENTS_TEXT.noLongerExists), "graceful 'Agent no longer exists'").toBeVisible({
        timeout: AGENTS_TIMEOUTS.ui,
      });
      await expect(adminAgents.row(globex.name), 'table refreshes').toHaveCount(0);
    });

    test('AP-37 - Delete fails due to server/network error', async ({ page, adminAgents }) => {
      const before = await agentCounts(page, acme.id);

      await page.context().setOffline(true);
      try {
        await adminAgents.deleteButton(acme.name).click();
        await adminAgents.confirmButton.click();
        await page.waitForTimeout(1_000);
      } finally {
        await page.context().setOffline(false);
      }

      const stillThere = (await readWorkspace(page)).agents.some((a) => a.id === acme.id);
      const after = await agentCounts(page, acme.id);
      if (stillThere) {
        await expect(adminAgents.toast(AGENTS_TEXT.offline), 'error message shown').toBeVisible();
        await expect(adminAgents.row(acme.name), 'row stays').toHaveCount(1);
        expect(after, 'no partial deletion of documents/chats').toEqual(before);
      } else {
        expect(after, 'deleted completely: no partial deletion').toEqual({ docs: 0, chats: 0, schedules: 0 });
        observe('Agents are deleted in the browser, so the delete completed while offline (no server call to fail).');
      }
    });

    test('AP-38 - Delete the last remaining agent', async ({ page, adminAgents, agentsList }) => {
      await keepAgents(page, [initech.id]);
      await adminAgents.waitReady();
      await expect(adminAgents.rows).toHaveCount(1);

      await adminAgents.deleteAgent(initech.name);

      await expect(adminAgents.layout.getByText(AGENTS_TEXT.noAgentsAdmin), 'empty state on admin panel').toBeVisible();
      await agentsList.open();
      await expect(agentsList.empty, 'empty state on workspace Agents page').toBeVisible();
      await expect(agentsList.count).toHaveText('0 agents');
    });

    test('AP-39 - Delete agent while a user is chatting with it', async ({ page, adminAgents }) => {
      observe('Workspace data lives in each browser; "User B" is simulated by a second tab of the same browser.');
      const userB = await openSecondTab(page, AGENTS_PATHS.agent(globex.id));
      const errorsB: string[] = [];
      userB.on('pageerror', (e) => errorsB.push(e.message));
      try {
        const detailB = new AgentDetailPage(userB);
        await detailB.waitReady();
        await detailB.startChat.click();
        const composerB = userB.getByTestId(AGENTS_IDS.composer);
        await composerB.fill('How is Customer Type mapped?');
        await userB.getByTestId(AGENTS_IDS.send).click();
        await expect(userB.getByTestId(AGENTS_IDS.assistantMessage)).toHaveCount(1, { timeout: AGENTS_TIMEOUTS.reply });

        // 1. Admin deletes Globex
        await adminAgents.reload();
        await adminAgents.deleteAgent(globex.name);

        // 2. User B sends a message (the app may already have closed the chat and said why)
        if (await composerB.isVisible()) {
          await composerB.fill('What happens to the Display Name field?');
          await userB.getByTestId(AGENTS_IDS.send).click();
        } else {
          observe("User B's chat was closed as soon as the admin deleted Globex, before another message could be sent.");
        }

        await expect(
          userB.getByText(/no longer (exists|available)|unavailable|was deleted|not found|choose an agent/i).first(),
          'clear message that the agent is unavailable',
        ).toBeVisible({ timeout: AGENTS_TIMEOUTS.ui });
        await expect(userB.locator('body'), 'no blank screen').not.toBeEmpty();
        expect(errorsB, 'no crash').toEqual([]);
      } finally {
        await userB.close();
      }
    });
  });

  test.describe('UI', () => {
    test('AP-40 - Action button styling', async ({ page, adminAgents }) => {
      const open = adminAgents.openButton(acme.name);
      const del = adminAgents.deleteButton(acme.name);

      expect(isReddish(await rgbOf(del)), 'Delete shown in red').toBe(true);
      for (const [label, button] of [['Open', open], ['Delete', del]] as const) {
        const before = await button.evaluate((el) => `${getComputedStyle(el).backgroundColor}|${getComputedStyle(el).color}`);
        await button.hover();
        await page.waitForTimeout(300); // CSS transition
        const after = await button.evaluate((el) => `${getComputedStyle(el).backgroundColor}|${getComputedStyle(el).color}`);
        expect(after, `${label}: hover state`).not.toBe(before);
        expect(await button.evaluate((el) => getComputedStyle(el).cursor), `${label}: pointer cursor`).toBe('pointer');
      }
    });

    test('AP-41 - Theme toggle on Agents panel', async ({ adminAgents }) => {
      const before = await adminAgents.theme();
      const cell = adminAgents.rows.first().locator('td').nth(1);

      await adminAgents.themeButton.click();
      await expect.poll(() => adminAgents.theme(), 'theme switches').not.toBe(before);
      const switched = await adminAgents.theme();
      expect(await contrastRatio(cell), `table text readable in ${switched}`).toBeGreaterThanOrEqual(4.5);

      await adminAgents.reload();
      expect(await adminAgents.theme(), 'choice persists after refresh').toBe(switched);

      await adminAgents.themeButton.click();
      await expect.poll(() => adminAgents.theme()).toBe(before);
      expect(await contrastRatio(cell), `table text readable in ${before}`).toBeGreaterThanOrEqual(4.5);
    });
  });
});
