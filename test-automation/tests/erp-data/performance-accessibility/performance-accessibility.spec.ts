import { test, expect, observe, openSecondAdmin } from '../../admin-common/support/fixtures';
import { recordsWithId, serverCounts } from '../../admin-common/support/panels-api';
import { COLLECTIONS, PANEL_PATHS, PANEL_TIMEOUTS, SECOND_ADMIN } from '../../admin-common/support/panels-config';
import { ErpDataPage } from '../../admin-common/support/panels.page';
import { contrastRatio } from '../../agents/support/ui-checks';
import { qaCompany } from '../support/erp-write-helpers';

/**
 * ERP Data > performance and accessibility.
 * Timings are taken with the server warm (the page is opened once before measuring). Budgets come
 * from panels-config (ERP_CARDS_BUDGET_MS, ERP_COLLECTION_BUDGET_MS, ERP_PAGE_BUDGET_MS in .env).
 * Screen-reader checks are automated as what a screen reader reads: accessible names, table headers
 * and contrast; a manual NVDA / VoiceOver pass is still worth doing.
 */

test.describe('Performance & accessibility', () => {
  test('TC-ERP-122 - Card grid load time', async ({ erpData }) => {
    await erpData.open(); // warm the server

    const started = Date.now();
    await erpData.reload();
    await erpData.waitForCards();
    await expect(erpData.cards).toHaveCount(11);
    const elapsed = Date.now() - started;

    test.info().annotations.push({ type: 'timing', description: `counts visible after ${elapsed} ms` });
    expect(elapsed, `counts visible within ${PANEL_TIMEOUTS.cardsBudget} ms`).toBeLessThanOrEqual(PANEL_TIMEOUTS.cardsBudget);
  });

  test('TC-ERP-123 - Largest collection load and paging time', async ({ erpData }) => {
    await erpData.open();

    let started = Date.now();
    await erpData.openCollection('Invoices & Bills');
    await expect(erpData.rows.first()).toBeVisible();
    const openMs = Date.now() - started;

    started = Date.now();
    await erpData.next.click();
    await expect(erpData.pageLabel).toContainText('Page 2 of');
    const nextMs = Date.now() - started;

    started = Date.now();
    await erpData.prev.click();
    await expect(erpData.pageLabel).toContainText('Page 1 of');
    const prevMs = Date.now() - started;

    test.info().annotations.push({ type: 'timing', description: `open ${openMs} ms, Next ${nextMs} ms, Previous ${prevMs} ms` });
    expect(openMs, `opens within ${PANEL_TIMEOUTS.collectionBudget} ms`).toBeLessThanOrEqual(PANEL_TIMEOUTS.collectionBudget);
    expect(nextMs, `Next within ${PANEL_TIMEOUTS.pageChangeBudget} ms`).toBeLessThanOrEqual(PANEL_TIMEOUTS.pageChangeBudget);
    expect(prevMs, `Previous within ${PANEL_TIMEOUTS.pageChangeBudget} ms`).toBeLessThanOrEqual(PANEL_TIMEOUTS.pageChangeBudget);
  });

  test('TC-ERP-124 - Two admins add records at the same time', async ({ browser, erpData, temp, records }) => {
    const creds = SECOND_ADMIN ?? (await temp.create({ tag: 'erp-concurrent', role: 'admin' }));
    const second = await openSecondAdmin(browser, creds, PANEL_PATHS.erpData);
    try {
      const other = new ErpDataPage(second.page);
      other.session = second.session;
      const before = (await serverCounts()).companies;

      await erpData.open();
      await other.waitForCards();
      for (const erp of [erpData, other]) {
        await erp.openCollection('Companies');
        await erp.openAddRecord();
      }
      const a = await qaCompany();
      const b = await qaCompany();
      records.track('companies', String(a.company_id));
      records.track('companies', String(b.company_id));
      await erpData.form.fill(a);
      await other.form.fill(b);

      // Both click Save at the same moment
      const [resA, resB] = await Promise.all([erpData.form.submit(), other.form.submit()]);

      expect(resA.status(), 'admin 1 saved').toBeLessThan(300);
      expect(resB.status(), 'admin 2 saved').toBeLessThan(300);
      expect(await recordsWithId('companies', String(a.company_id)), 'record 1 stored once').toHaveLength(1);
      expect(await recordsWithId('companies', String(b.company_id)), 'record 2 stored once').toHaveLength(1);
      expect((await serverCounts()).companies, 'count +2').toBe(before + 2);
    } finally {
      await second.page.context().close();
    }
  });

  test('TC-ERP-125 - Screen reader and contrast', async ({ page, erpData }) => {
    await erpData.open();
    await erpData.openCollection('Companies');

    // Table headers are real <th> cells, one per column
    const headerCells = erpData.grid.locator('thead th');
    expect(await headerCells.count(), 'table headers announced').toBeGreaterThan(1);
    // Buttons and search are labelled
    await expect(erpData.search, 'search box labelled').toHaveAccessibleName(/search/i);
    await expect(erpData.prev, 'Previous labelled').toHaveAccessibleName(/previous/i);
    await expect(erpData.next, 'Next labelled').toHaveAccessibleName(/next/i);
    await expect(erpData.addRecord, 'Add record labelled').toHaveAccessibleName(/add record/i);
    await expect(erpData.back, 'Back labelled').toHaveAccessibleName(/back/i);

    // Contrast of the grey subtitles (records view and card grid)
    const ratios: Record<string, number> = { 'records subtitle': await contrastRatio(erpData.subtitle) };
    await erpData.goBack();
    await erpData.waitForCards();
    ratios['card subtitle'] = await contrastRatio(erpData.cards.first().locator('small'));
    ratios['section text'] = await contrastRatio(page.locator('.erp-section-heading .card-sub').first());
    test.info().annotations.push({ type: 'contrast', description: JSON.stringify(ratios) });
    for (const [what, ratio] of Object.entries(ratios)) expect.soft(ratio, `${what} contrast ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(4.5);
    observe('Screen-reader output checked through accessible names and table headers; a manual NVDA / VoiceOver pass is advised.');
  });

  test('TC-ERP-126 - Column header formatting', async ({ erpData }) => {
    await erpData.open();
    const styles = new Map<string, string[]>();
    const styleOf = (h: string) => (h === h.toLowerCase() ? 'lower case' : /^([A-Z][a-z0-9]*|ID|AR|AP)( ([A-Z][a-z0-9]*|ID|AR|AP))*$/.test(h) ? 'Title Case' : 'mixed');

    for (const c of COLLECTIONS) {
      await erpData.openCollection(c.label);
      const headers = await erpData.headers();
      for (const h of headers) {
        expect.soft(h, `${c.label}: header readable (no underscores)`).not.toMatch(/_/);
        expect.soft(h.trim().length, `${c.label}: header not empty`).toBeGreaterThan(0);
        const style = styleOf(h);
        styles.set(style, [...(styles.get(style) ?? []), `${c.label}: ${h}`]);
      }
      await erpData.goBack();
      await erpData.waitForCards();
    }
    test.info().annotations.push({ type: 'headers', description: [...styles].map(([s, l]) => `${s}: ${l.length}`).join('; ') });
    expect([...styles.keys()], 'one consistent casing across all 11 collections').toHaveLength(1);
    // Abbreviations: "company id" vs "Company ID" - a lower-case "id" in a Title Case scheme is inconsistent.
    if (styles.has('lower case')) observe('Headers are the raw field names in lower case (e.g. "company id"), not "Company ID".');
  });
});
