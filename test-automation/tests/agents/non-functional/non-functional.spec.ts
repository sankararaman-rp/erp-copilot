import type { Page } from '@playwright/test';
import { test, expect, observe } from '../support/fixtures';
import { AGENTS_IDS, AGENTS_PATHS, AGENTS_TIMEOUTS, SEED_AGENTS } from '../support/agents-config';
import { contrastRatio, trackConsoleErrors, trackFailedRequests } from '../support/ui-checks';

const { acme, globex, initech } = SEED_AGENTS;

/** data-testid (or text) of the focused element. */
const focused = (page: Page) =>
  page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    return el ? el.getAttribute('data-testid') ?? (el.textContent ?? '').trim().slice(0, 40) : '';
  });

/** Presses Tab until the focused element matches, at most `max` times. Returns the test ids visited. */
async function tabTo(page: Page, match: (id: string) => boolean, max = 80): Promise<string[]> {
  const seen: string[] = [];
  for (let i = 0; i < max; i++) {
    await page.keyboard.press('Tab');
    const id = await focused(page);
    seen.push(id);
    if (match(id)) return seen;
  }
  return seen;
}

/** The focused element shows a visible focus indicator (outline or box-shadow). */
const hasFocusRing = (page: Page) =>
  page.evaluate(() => {
    const el = document.activeElement as HTMLElement;
    const s = getComputedStyle(el);
    return (s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0) || s.boxShadow !== 'none';
  });

test.describe('Non-functional', () => {
  test.beforeEach(async ({ adminAgents }) => {
    await adminAgents.openAsAdmin(AGENTS_PATHS.adminAgents);
    await adminAgents.waitReady();
  });

  test.describe('Performance', () => {
    test('NFR-01 - Page load time', async ({ page, adminAgents, agentDetail }) => {
      // The first load (above, in beforeEach) woke the server; measure warm loads.
      const panelStart = Date.now();
      await page.reload();
      await adminAgents.waitReady();
      await expect(adminAgents.rows).toHaveCount(3);
      const panelMs = Date.now() - panelStart;

      await agentDetail.open(acme.id);
      const detailStart = Date.now();
      await page.reload();
      await agentDetail.waitReady();
      await expect(agentDetail.stats).toBeVisible();
      const detailMs = Date.now() - detailStart;

      test.info().annotations.push({ type: 'load time', description: `Agents panel ${panelMs} ms, agent detail ${detailMs} ms (warm)` });
      expect(panelMs, `Agents panel within ${AGENTS_TIMEOUTS.loadBudget} ms`).toBeLessThan(AGENTS_TIMEOUTS.loadBudget);
      expect(detailMs, `agent detail within ${AGENTS_TIMEOUTS.loadBudget} ms`).toBeLessThan(AGENTS_TIMEOUTS.loadBudget);
    });
  });

  test.describe('Compatibility', () => {
    test('NFR-02 - Cross-browser', async ({ page, adminAgents, agentDetail, browserName, pageErrors }) => {
      observe(`Run with --project=chrome / edge / firefox / safari to repeat on each browser (this run: ${browserName}).`);

      expect((await adminAgents.headers()).slice(0, 6)).toEqual(['Agent', 'Client', 'Owner', 'Documents', 'Chats', 'Created']);
      await expect(adminAgents.rows).toHaveCount(3);

      await adminAgents.deleteButton(initech.name).click();
      await expect(adminAgents.confirmModal).toBeVisible();
      await adminAgents.confirmCancel.click();
      await expect(adminAgents.confirmModal).toBeHidden();

      await adminAgents.openButton(acme.name).click();
      await agentDetail.waitReady();
      await expect(agentDetail.subtitle).toHaveText(`${acme.client} · ${acme.source} to ${acme.target}`);
      for (const tab of ['knowledge', 'config', 'analytics', 'overview'] as const) await agentDetail.selectTab(tab);
      await agentDetail.pin.click();
      await expect(agentDetail.pin).toHaveAttribute('aria-pressed', 'false');

      const box = await agentDetail.title.boundingBox();
      expect(box!.width, 'header laid out').toBeGreaterThan(100);
      expect(pageErrors, `${browserName}: no errors`).toEqual([]);
      expect(page.url()).toContain('#agent-acme');
    });
  });

  test.describe('Accessibility', () => {
    test('NFR-03 - Keyboard navigation', async ({ page, adminAgents, agentDetail }) => {
      // Admin table: Open and Delete reachable with Tab, focus visible
      let seen = await tabTo(page, (id) => id === AGENTS_IDS.adminOpen);
      expect(seen.at(-1), 'Open reachable with Tab').toBe(AGENTS_IDS.adminOpen);
      expect(await hasFocusRing(page), 'focus visible on Open').toBe(true);
      seen = await tabTo(page, (id) => id === AGENTS_IDS.adminDelete, 5);
      expect(seen.at(-1), 'Delete reachable with Tab').toBe(AGENTS_IDS.adminDelete);
      expect(await hasFocusRing(page), 'focus visible on Delete').toBe(true);
      await page.keyboard.press('Shift+Tab');
      expect(await focused(page), 'Shift+Tab goes back to Open').toBe(AGENTS_IDS.adminOpen);
      await page.keyboard.press('Tab');

      // Delete dialog keeps focus inside
      await page.keyboard.press('Enter');
      await expect(adminAgents.confirmModal, 'Enter opens the delete dialog').toBeVisible();
      for (let i = 0; i < 6; i++) {
        await page.keyboard.press('Tab');
        const inside = await adminAgents.confirmModal.evaluate((m) => m.contains(document.activeElement));
        expect(inside, `focus stays in the dialog (Tab ${i + 1})`).toBe(true);
      }
      await page.keyboard.press('Escape');
      await expect(adminAgents.confirmModal).toBeHidden();

      // Agent page: tabs, Pinned, Start chat, starters
      await agentDetail.open(acme.id);
      await page.locator('body').focus();
      const visited = new Set(await tabTo(page, (id) => id === AGENTS_IDS.starterChip, 120));
      for (const id of [AGENTS_IDS.pinDetail, AGENTS_IDS.startChat, AGENTS_IDS.tabOverview, AGENTS_IDS.tabKnowledge, AGENTS_IDS.tabConfig, AGENTS_IDS.tabAnalytics, AGENTS_IDS.starterChip]) {
        expect(visited.has(id), `${id} reachable with Tab`).toBe(true);
      }
      await page.keyboard.press('Enter');
      await expect(page, 'Enter on a starter opens a chat').toHaveURL(/#chat-[a-z0-9]+$/, { timeout: AGENTS_TIMEOUTS.ui });
    });

    test('NFR-04 - Screen reader labels and contrast', async ({ page, agentDetail, agentsList }) => {
      // 1. Icon buttons have aria-labels
      await agentsList.open();
      const iconButtons = [
        page.getByTestId(AGENTS_IDS.theme).first(),
        agentsList.cardById(globex.id).getByTestId(AGENTS_IDS.cardPin),
        page.getByTestId(AGENTS_IDS.navBack),
        page.getByTestId(AGENTS_IDS.navForward),
      ];
      for (const button of iconButtons) {
        const label = (await button.getAttribute('aria-label')) ?? '';
        expect(label.trim(), `${await button.getAttribute('data-testid')}: aria-label`).not.toBe('');
      }

      // 2. Grey (secondary) text contrast, WCAG AA 4.5:1
      await agentDetail.open(acme.id);
      const grey = [
        page.locator('.page-head p, .card-sub, .muted').filter({ visible: true }),
        agentDetail.instructions,
        agentDetail.stats.locator('.stat span'),
      ];
      for (const group of grey) {
        for (const el of (await group.all()).slice(0, 6)) {
          const text = (await el.innerText()).trim().slice(0, 30);
          expect(await contrastRatio(el), `"${text}" meets WCAG AA contrast`).toBeGreaterThanOrEqual(4.5);
        }
      }
    });
  });

  test.describe('Console', () => {
    test('NFR-05 - No console errors', async ({ page, adminAgents, agentDetail, pageErrors }) => {
      const consoleErrors = trackConsoleErrors(page);
      const failed = trackFailedRequests(page);

      // Open
      await adminAgents.openButton(acme.name).click();
      await agentDetail.waitReady();
      // Tab switches
      for (const tab of ['knowledge', 'config', 'analytics', 'overview'] as const) await agentDetail.selectTab(tab);
      // Pin
      await agentDetail.pin.click();
      await agentDetail.pin.click();
      // Delete
      await adminAgents.open();
      await adminAgents.deleteAgent(initech.name);
      await expect(adminAgents.row(initech.name)).toHaveCount(0);

      expect(pageErrors, 'no JavaScript errors').toEqual([]);
      expect(consoleErrors, 'no console errors').toEqual([]);
      expect(failed, 'no failed requests').toEqual([]);
    });
  });

  test.describe('Shortcuts', () => {
    test('NFR-06 - Keyboard shortcuts from agent page', async ({ page, adminAgents, agentDetail }) => {
      await adminAgents.openButton(acme.name).click();
      await agentDetail.waitReady();

      await agentDetail.title.click();
      await page.keyboard.press('ControlOrMeta+Shift+O');
      await expect(page, 'Ctrl+Shift+O: new chat opens').toHaveURL(/#new$/);
      await expect(page.getByTestId(AGENTS_IDS.composer)).toBeVisible();

      await agentDetail.open(acme.id);
      await agentDetail.title.click();
      await page.keyboard.press('ControlOrMeta+K');
      await expect(page.getByTestId(AGENTS_IDS.palette), 'Ctrl+K: search opens').toBeVisible();
    });
  });
});
