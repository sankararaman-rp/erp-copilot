import { test, expect } from '../../admin-common/support/fixtures';
import { PANEL_TEXT, PANELS, POLICY_KEYS, POLICY_LABELS } from '../../admin-common/support/panels-config';

/**
 * Settings > Page (TC-SET-001..003): opening Settings and the text of its sections.
 * "Workspace data > Reset demo data" is out of scope (never clicked).
 */
const settingsPanel = PANELS.find((p) => p.key === 'settings')!;

test.describe('Settings - Page', () => {
  test('TC-SET-001 - Open Settings from the sidebar', async ({ settings }) => {
    await settings.openAsAdmin('/#admin-database');
    await settings.navItem(settingsPanel).click();
    await settings.expectPanel(settingsPanel);
    for (const heading of ['User permissions', 'ERP Data', 'Workspace data']) {
      await expect(settings.section(heading), `section '${heading}'`).toBeVisible();
    }
  });

  test('TC-SET-002 - User permissions content', async ({ settings }) => {
    await settings.open();
    const section = settings.section(PANEL_TEXT.userPermissions);
    await expect(section.getByRole('heading', { name: PANEL_TEXT.userPermissions })).toBeVisible();
    await expect(section, 'intro text').toContainText(PANEL_TEXT.userPermissionsText);
    await expect(section.locator('input[role="switch"]'), 'three toggles').toHaveCount(3);
    for (const key of POLICY_KEYS) {
      const row = settings.toggleRow(key);
      await expect(row, `${key}: title`).toContainText(POLICY_LABELS[key].title);
      await expect(row, `${key}: description`).toContainText(POLICY_LABELS[key].description);
      await expect(settings.toggle(key), `${key}: labelled switch`).toHaveAttribute('aria-label', POLICY_LABELS[key].title);
    }
  });

  test('TC-SET-003 - ERP Data section content', async ({ settings, page }) => {
    await settings.open();
    const section = settings.section('ERP Data');
    await expect(section, 'description').toContainText(PANEL_TEXT.erpDataSettingsText);
    await expect(settings.exportSql, 'Export button').toHaveText(/Export current data as SQL/);
    await expect(settings.restoreDb, 'Restore button').toHaveText(/Restore sample ERP data/);
    // Destructive button is red.
    const color = await settings.restoreDb.evaluate((el) => getComputedStyle(el).color);
    const [r, g, b] = (color.match(/\d+/g) ?? ['0', '0', '0']).map(Number);
    expect(r > 120 && r > g + 40 && r > b + 30, `Restore button is red (${color})`).toBe(true);
    await expect(page.getByTestId('modal-confirm'), 'nothing was clicked').toHaveCount(0);
  });
});
