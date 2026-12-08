import { test, expect, observe } from '../support/fixtures';
import type { Row } from '../support/admin-api';
import { addDays, cloneRow, todayIn } from '../support/erp-data';
import { openPrompt } from '../support/flows';
import { auditEntry, mockAudit, mockSnapshot } from '../support/mocks';
import { TILE_NAMES } from '../support/dashboard-config';

test.describe('Dashboard UI - Layout', () => {
  test('TC-018 - Large values display without overflow', async ({ page, adminDashboard }) => {
    test.setTimeout(240_000);
    const COMPANIES = 12_450;
    const EXTRA_OVERDUE_INVOICES = 12_000;
    await mockSnapshot(page, (tables) => {
      const company = tables.companies[0];
      tables.companies = Array.from({ length: COMPANIES }, (_, i) =>
        cloneRow(company, { company_id: `PWC${i}`, name: `PW Company ${i}` } as Partial<Row>),
      );
      // Re-point the other rows to a company that still exists.
      for (const [name, rows] of Object.entries(tables)) {
        if (name !== 'companies') for (const row of rows) if ('company_id' in row) row.company_id = 'PWC0';
      }
      const invoice = tables.documents.find((d) => d.doc_type === 'Invoice')!;
      for (let i = 0; i < EXTRA_OVERDUE_INVOICES; i++) {
        // Unpaid and due 30 days ago: overdue under the app's rule (DASH-09), whatever the copied invoice's due date.
        tables.documents.push(
          cloneRow(invoice, { document_id: `PW-INV-${i}`, status: 'Overdue', due_date: addDays(todayIn(), -30) } as Partial<Row>),
        );
      }
    });
    await adminDashboard.openAsAdmin();
    expect(await adminDashboard.tileNumber('companies')).toBe(COMPANIES);
    expect(await adminDashboard.tileNumber('aiSignals')).toBeGreaterThan(10_000);

    for (const width of [1920, 1366]) {
      await test.step(`${width} px wide`, async () => {
        await page.setViewportSize({ width, height: 1000 });
        for (const name of TILE_NAMES) {
          const fits = await adminDashboard.tile(name).evaluate((number) => {
            const tile = number.parentElement!.getBoundingClientRect();
            const box = number.getBoundingClientRect();
            return box.left >= tile.left - 1 && box.right <= tile.right + 1 && number.scrollWidth <= number.clientWidth + 1;
          });
          expect.soft(fits, `"${name}" number fits inside its tile at ${width} px`).toBe(true);
        }
        const noHorizontalScroll = await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
        expect.soft(noHorizontalScroll, `layout not broken at ${width} px (no horizontal scroll)`).toBe(true);
      });
    }
    const companiesText = await adminDashboard.tile('companies').innerText();
    const signalsText = await adminDashboard.tile('aiSignals').innerText();
    if (!companiesText.includes(',') || !signalsText.includes(',')) {
      observe(`Thousands separators differ between tiles: Companies "${companiesText}", AI signals "${signalsText}".`);
    }
  });

  test('TC-034 - Very long email wraps without breaking the layout', async ({ page, adminDashboard }) => {
    const LONG_EMAIL = 'averyveryverylongemailaddress.for.testing@example-company.com';
    await mockAudit(page, (real) => [auditEntry({ actor: LONG_EMAIL, detail: 'Signed in with Email' }), ...real]);
    await adminDashboard.openAsAdmin();

    expect((await adminDashboard.recentEntries())[0].actor, 'the long-email entry is first').toBe(LONG_EMAIL);

    // TC-034 is about the long-email entry (the first row). Other rows come from real audit data
    // and are only reported (see DASH-06), so leftover data cannot change this result.
    const { layout, otherRowsOverflowing } = await adminDashboard.recentActivity.evaluate((panel) => {
      const p = panel.getBoundingClientRect();
      const runsPastPanel = (row: Element) =>
        [row, ...row.querySelectorAll('*')].some((el) => el.getBoundingClientRect().right > p.right + 1);
      const rows = [...panel.children];
      const row = rows[0];
      const pill = row.querySelector('.pill')!.getBoundingClientRect();
      const time = row.querySelector('small')!.getBoundingClientRect();
      return {
        layout: {
          rowInsidePanel: !runsPastPanel(row),
          emailInsidePanel: time.right <= p.right + 1,
          badgeVisible: pill.width > 0 && pill.right <= p.right + 1,
          badgeAndTimeInSameRow: time.top >= pill.top - 1 && time.top <= row.getBoundingClientRect().bottom,
          pageScrollsSideways: document.documentElement.scrollWidth > innerWidth,
        },
        otherRowsOverflowing: rows
          .slice(1)
          .filter(runsPastPanel)
          .map((r) => (r as HTMLElement).innerText.replace(/\s+/g, ' ').trim().slice(0, 100)),
      };
    });
    if (otherRowsOverflowing.length > 0) {
      observe(`DASH-06: ${otherRowsOverflowing.length} other row(s) run past the panel: ${otherRowsOverflowing.join(' | ')}`);
    }
    expect(layout).toEqual({
      rowInsidePanel: true,
      emailInsidePanel: true,
      badgeVisible: true,
      badgeAndTimeInSameRow: true,
      pageScrollsSideways: false,
    });
  });

  test('TC-052 - Long briefing displays correctly', async ({ page, adminDashboard, chat }) => {
    await adminDashboard.openAsAdmin();
    await openPrompt(adminDashboard.briefingButton, chat);
    await chat.sendAndWait();
    await chat.replyTextWithTable();

    const layout = await chat.lastReply.evaluate((message) => ({
      messageOverflows: message.scrollWidth > message.clientWidth + 1,
      pageScrollsSideways: document.documentElement.scrollWidth > innerWidth,
    }));
    expect(layout, 'text wraps or scrolls inside the card').toEqual({ messageOverflows: false, pageScrollsSideways: false });
    observe("The briefing is shown in the chat workspace, so it cannot overlap the dashboard's Recent activity panel.");
    await expect(page.getByTestId('adm-recent-audit')).toHaveCount(0);
  });

  test('TC-067 - Responsive layout', async ({ page, adminDashboard }) => {
    await adminDashboard.openAsAdmin();

    for (const width of [1920, 1366, 768, 375]) {
      await test.step(`${width} px wide`, async () => {
        await page.setViewportSize({ width, height: 900 });
        await page.waitForTimeout(300);

        const sideways = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
        expect.soft(sideways, `no horizontal scroll at ${width} px (extra width in px)`).toBeLessThanOrEqual(0);

        for (const name of TILE_NAMES) {
          const box = await adminDashboard.tile(name).boundingBox();
          expect.soft(!!box && box.x >= 0 && box.x + box.width <= width + 1, `"${name}" tile fits at ${width} px`).toBe(true);
        }

        const navUsable =
          (await adminDashboard.navDashboard.isVisible()) ||
          (await page.getByRole('button', { name: /menu|sidebar|navigation/i }).first().isVisible());
        expect.soft(navUsable, `sidebar is visible or can be opened at ${width} px`).toBe(true);

        if (width <= 768) {
          const briefing = await page.locator('.ai-briefing-card').boundingBox();
          const activity = await adminDashboard.recentActivity.boundingBox();
          expect
            .soft(
              !!briefing && !!activity && activity.y >= briefing.y + briefing.height - 1,
              `Recent activity is below AI Command Center at ${width} px`,
            )
            .toBe(true);
        }
      });
    }
  });
});
