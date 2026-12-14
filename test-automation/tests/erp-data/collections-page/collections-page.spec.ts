import { test, expect, observe } from '../../admin-common/support/fixtures';
import { adminSession } from '../../dashboard/support/admin-api';
import { seedSession } from '../../dashboard/support/admin-dashboard.page';
import { restoreSampleData, serverCounts, validRecord, tableInfo } from '../../admin-common/support/panels-api';
import {
  BASELINE_TOTAL,
  COLLECTIONS,
  PANEL_PATHS,
  PANEL_TEXT,
  PANEL_TIMEOUTS,
  PANELS,
  SKIP_ERP_RESTORE,
} from '../../admin-common/support/panels-config';
import { contrastOf } from '../support/erp-view-helpers';

/**
 * ERP Data > collection cards (#admin-database).
 * The cards and their count badges are SQL counts over the snapshot (GET /api/data/snapshot) loaded
 * into the browser. The snapshot is the app's copy of MongoDB, so it stands in for Compass / mongosh.
 * Sample-data counts (30 ... 7, total 3,988) only hold right after "Restore sample ERP data".
 */

const erpPanel = PANELS[0];

test.describe('ERP Data - Collections page', () => {
  test('TC-ERP-001 - Open ERP Data from the sidebar', async ({ erpData }) => {
    await erpData.openAsAdmin(PANEL_PATHS.dashboard);
    await erpData.navItem(erpPanel).click();

    await erpData.expectPanel(erpPanel);
    await expect(erpData.crumb).toHaveText(PANEL_TEXT.crumb);
    await erpData.waitForCards();
    await expect(erpData.layout.getByRole('heading', { name: PANEL_TEXT.erpSectionHeading })).toBeVisible();
    await expect(erpData.layout.getByText(PANEL_TEXT.erpSectionText)).toBeVisible();
    await expect(erpData.cards, '11 cards').toHaveCount(11);
  });

  test('TC-ERP-002 - All 11 collection cards shown in the right order', async ({ erpData, settings }) => {
    await erpData.open();

    const titles = await erpData.cardTitles();
    expect(titles, 'cards in the sheet order').toEqual(COLLECTIONS.map((c) => c.label));
    expect(new Set(titles).size, 'no duplicates').toBe(titles.length);

    await settings.open();
    await expect(settings.layout.getByText(/across 11 collections/), "Settings says '11 collections'").toBeVisible();
  });

  test('TC-ERP-003 - Card description text', async ({ erpData }) => {
    await erpData.open();
    for (const c of COLLECTIONS) {
      await expect.soft(erpData.cardSubtitle(c.label), `${c.label} subtitle`).toHaveText(c.note);
      const clipped = await erpData.cardSubtitle(c.label).evaluate((el) => el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).whiteSpace === 'nowrap');
      expect.soft(clipped, `${c.label} subtitle not cut off`).toBe(false);
    }
  });

  test('TC-ERP-004 - Baseline record counts after sample data restore', async ({ erpData }) => {
    test.setTimeout(240_000);
    if (SKIP_ERP_RESTORE) observe('SKIP_ERP_RESTORE=1: sample data not restored; counts compared with the server instead of the baseline.');
    else {
      await restoreSampleData();
      // A run showed the server serving the OLD data for about a minute after the restore answered.
      // Wait for the server to serve the restored data (recorded when it lags), then check the page.
      const restoredAt = Date.now();
      await expect
        .poll(async () => Object.values(await serverCounts()).reduce((a, b) => a + b, 0), {
          message: 'server serves the restored sample data',
          timeout: 120_000,
          intervals: [2_000, 5_000],
        })
        .toBe(BASELINE_TOTAL);
      const lag = Date.now() - restoredAt;
      if (lag > 3_000) observe(`The server served the restored counts only ${Math.round(lag / 1000)} s after the restore request finished.`);
    }
    const server = await serverCounts();

    await erpData.open();
    const shown = await erpData.cardCounts();
    for (const c of COLLECTIONS) {
      const expected = SKIP_ERP_RESTORE ? server[c.table] : c.baseline;
      expect.soft(shown[c.label], `${c.label} count`).toBe(expected);
    }
    const total = Object.values(shown).reduce((a, b) => a + b, 0);
    if (!SKIP_ERP_RESTORE) expect(total, 'total of all cards').toBe(BASELINE_TOTAL);
  });

  test('TC-ERP-005 - Card count equals the N records label inside each collection', async ({ erpData }) => {
    test.setTimeout(240_000);
    await erpData.open();
    for (const c of COLLECTIONS) {
      const badge = await erpData.cardCount(c.label);
      await erpData.openCollection(c.label);
      expect.soft(await erpData.countShown(), `${c.label}: badge ${badge} = 'N records'`).toBe(badge);
      await erpData.goBack();
      await expect(erpData.cardGrid).toBeVisible();
    }
  });

  test('TC-ERP-006 - Card count equals the MongoDB document count', async ({ erpData }) => {
    await erpData.open();
    const server = await serverCounts();
    const shown = await erpData.cardCounts();
    for (const c of COLLECTIONS) expect.soft(shown[c.label], `${c.label}: card = server count`).toBe(server[c.table]);
    observe('MongoDB counts are read through GET /api/data/snapshot (the data the server serves from MongoDB), not with mongosh.');
  });

  test('TC-ERP-007 - Card count updates after Add record', async ({ erpData, records }) => {
    await erpData.open();
    const before = await erpData.cardCounts();

    const company = await validRecord('companies', { name: `PW QA Test Industries ${Date.now()}` });
    const pk = (await tableInfo('companies')).primaryKey;
    await erpData.openCollection('Companies');
    await erpData.openAddRecord();
    records.track('companies', String(company[pk]));
    await erpData.form.fill(company);
    const res = await erpData.form.submit();
    expect(res.status(), `company saved: ${await res.text()}`).toBeLessThan(300);
    await expect(erpData.toast(PANEL_TEXT.recordSaved)).toBeVisible({ timeout: PANEL_TIMEOUTS.server });

    await erpData.goBack();
    await erpData.waitForCards();
    const after = await erpData.cardCounts();
    expect(after['Companies'], 'Companies +1').toBe(before['Companies'] + 1);
    for (const c of COLLECTIONS.filter((x) => x.table !== 'companies')) expect.soft(after[c.label], `${c.label} unchanged`).toBe(before[c.label]);
  });

  test('TC-ERP-008 - Each card opens its collection', async ({ erpData }) => {
    test.setTimeout(240_000);
    await erpData.open();
    for (const c of COLLECTIONS) {
      const count = await erpData.cardCount(c.label);
      await erpData.openCollection(c.label);
      await expect.soft(erpData.tableName, `${c.label} title`).toHaveText(c.label);
      if (count > 0) await expect.soft(erpData.rows.first(), `${c.label} records loaded`).toBeVisible();
      await erpData.goBack();
      await expect(erpData.cardGrid).toBeVisible();
    }
  });

  test('TC-ERP-009 - Cards usable by keyboard', async ({ page, erpData }) => {
    await erpData.open();
    const first = erpData.cards.first();
    await first.focus();
    const titles: string[] = [];
    for (let i = 0; i < 11; i++) {
      const focused = await page.evaluate(() => (document.activeElement?.getAttribute('data-testid') === 'adm-collection-card' ? document.activeElement.querySelector('strong')?.textContent ?? '' : ''));
      if (!focused) break;
      titles.push(focused.trim());
      if (i === 0) {
        const outline = await first.evaluate((el) => {
          const s = getComputedStyle(el);
          return (s.outlineStyle !== 'none' && s.outlineWidth !== '0px') || s.boxShadow !== 'none';
        });
        expect(outline, 'visible focus outline').toBe(true);
      }
      await page.keyboard.press('Tab');
    }
    expect(titles, 'Tab moves through the cards in page order').toEqual(COLLECTIONS.map((c) => c.label));

    await erpData.card('Companies').focus();
    await page.keyboard.press('Enter');
    await erpData.waitForRecords('Companies');
    await erpData.goBack();
    await erpData.card('Items').focus();
    await page.keyboard.press('Space');
    await erpData.waitForRecords('Items');
  });

  test('TC-ERP-010 - Card hover state', async ({ erpData }) => {
    await erpData.open();
    const style = (i: number) =>
      erpData.cards.nth(i).evaluate((el) => {
        const s = getComputedStyle(el);
        return { cursor: s.cursor, look: `${s.backgroundColor}|${s.borderColor}|${s.boxShadow}|${s.transform}` };
      });
    for (let i = 0; i < 11; i++) {
      const before = await style(i);
      await erpData.cards.nth(i).hover();
      await erpData.page.waitForTimeout(250);
      const after = await style(i);
      expect.soft(after.cursor, `card ${i + 1}: pointer cursor`).toBe('pointer');
      expect.soft(after.look, `card ${i + 1}: hover highlight`).not.toBe(before.look);
      await erpData.page.mouse.move(0, 0);
    }
  });

  test('TC-ERP-011 - Loading state on slow network', async ({ page, erpData }) => {
    await page.route('**/api/data/snapshot', async (route) => {
      await new Promise((r) => setTimeout(r, 5_000));
      await route.continue();
    });
    erpData.session = await adminSession();
    await seedSession(page, erpData.session);
    await page.goto(PANEL_PATHS.erpData);

    let sawLoader = false;
    const seen: string[] = [];
    const deadline = Date.now() + PANEL_TIMEOUTS.ready;
    while (Date.now() < deadline) {
      if (await page.getByText(/loading/i).filter({ visible: true }).count()) sawLoader = true;
      const badges = await erpData.cards.locator('.badge').allInnerTexts();
      seen.push(...badges);
      if (badges.length === 11 && !(await erpData.loadingDatabase.count())) break;
      await page.waitForTimeout(200);
    }
    expect(sawLoader, 'a loader is shown while the data loads').toBe(true);
    expect(seen.filter((b) => /NaN|undefined|null/.test(b)), 'no NaN / undefined while loading').toEqual([]);
    const server = await serverCounts();
    if (COLLECTIONS.every((c) => server[c.table] > 0)) {
      expect(seen.filter((b) => b.trim() === '0'), 'counts never shown as 0 while loading').toEqual([]);
    }
  });

  test('TC-ERP-012 - Counts API fails', async ({ page, erpData, pageErrors }) => {
    await erpData.openAsAdmin(PANEL_PATHS.dashboard);
    await page.route('**/api/data/snapshot', (route) => route.abort());
    await page.goto(PANEL_PATHS.erpData);
    await erpData.waitForApp();

    const error = page.getByText(/unavailable|couldn.t|can.t reach|failed|error/i).filter({ visible: true }).first();
    await expect(error, 'clear error message').toBeVisible({ timeout: PANEL_TIMEOUTS.ui });
    const badges = await erpData.cards.locator('.badge').allInnerTexts();
    expect(badges.filter((b) => b.trim() === '0'), 'no misleading zero counts').toEqual([]);
    expect(pageErrors, 'page does not crash').toEqual([]);
    if (!(await page.getByRole('button', { name: /retry/i }).count())) observe('No Retry button on ERP Data when the data cannot be loaded.');
  });

  test('TC-ERP-013 - Large count badge display', async ({ erpData }) => {
    await erpData.open();
    for (const label of ['Invoices & Bills', 'Chart of Accounts']) {
      const card = erpData.card(label);
      const [title, badge, box] = await Promise.all([card.locator('strong').boundingBox(), card.locator('.badge').boundingBox(), card.boundingBox()]);
      expect(title && badge && box, `${label}: title and badge shown`).toBeTruthy();
      const overlap = Math.min(title!.x + title!.width, badge!.x + badge!.width) - Math.max(title!.x, badge!.x) > 1 && Math.min(title!.y + title!.height, badge!.y + badge!.height) - Math.max(title!.y, badge!.y) > 1;
      expect(overlap, `${label}: badge does not overlap the title`).toBe(false);
      expect(badge!.x + badge!.width, `${label}: badge inside the card`).toBeLessThanOrEqual(box!.x + box!.width + 1);
      const text = (await card.locator('.badge').innerText()).trim();
      expect(text, `${label}: number format`).toMatch(/^\d+$|^\d{1,3}(,\d{3})+$/);
      observe(`${label} badge shows "${text}" (dashboard tiles use 1,050 style).`);
    }
    expect(await contrastOf(erpData.cards.first().locator('.badge')), 'badge readable').toBeGreaterThanOrEqual(3);
    observe('A 100,000+ record collection is not available in this environment; checked the largest one (Invoices & Bills).');
  });
});
