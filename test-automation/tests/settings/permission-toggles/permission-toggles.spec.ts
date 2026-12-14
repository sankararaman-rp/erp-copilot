import { test, expect, observe, openSecondAdmin } from '../../admin-common/support/fixtures';
import { getPolicy } from '../../admin-common/support/panels-api';
import { PANEL_PATHS, PANEL_TEXT, PANEL_TIMEOUTS, POLICY_KEYS, SECOND_ADMIN } from '../../admin-common/support/panels-config';
import { SettingsPage } from '../../admin-common/support/panels.page';

/**
 * Settings > Permission toggles, common behaviour (TC-SET-004..012).
 * Every test starts from all permissions ON and the `policy` fixture puts back the settings it found.
 */
test.describe('Settings - Permission toggles (common)', () => {
  test.beforeEach(async ({ policy }) => {
    await policy.remember();
    await policy.set({ allowLive: true, allowUploads: true, allowAgentCreate: true });
  });

  test('TC-SET-004 - Toggles show the saved server state', async ({ settings, policy }) => {
    await policy.set({ allowUploads: false });
    await settings.open();
    const server = await getPolicy();
    for (const key of POLICY_KEYS) {
      await expect(settings.toggle(key), `${key} matches the server (${server[key]})`).toBeChecked({ checked: server[key] });
    }
  });

  test('TC-SET-005 - Toggle saves without a Save button', async ({ settings }) => {
    await settings.open();
    await expect(settings.page.getByRole('button', { name: /^save$/i }), 'no Save button').toHaveCount(0);
    const res = await settings.flip('allowLive');
    expect(res.status(), 'PUT /api/admin/policy').toBe(200);
    expect(res.request().postDataJSON(), 'only the changed setting is sent').toEqual({ allowLive: false });
    await expect(settings.toggle('allowLive'), 'switch is OFF').not.toBeChecked();
    await expect(settings.toast(PANEL_TEXT.permissionsUpdated), 'success feedback').toBeVisible({ timeout: PANEL_TIMEOUTS.ui });
    expect((await getPolicy()).allowLive, 'saved on the server').toBe(false);
  });

  test('TC-SET-006 - Toggle state survives refresh', async ({ settings }) => {
    await settings.open();
    await settings.setTo('allowUploads', false);
    await settings.reload();
    await settings.waitReady();
    await expect(settings.toggle('allowUploads'), 'still OFF after refresh').not.toBeChecked();
  });

  test('TC-SET-007 - Toggle state is stored on the server', async ({ settings, browser, temp }) => {
    await settings.open();
    await settings.setTo('allowAgentCreate', false);

    const creds = SECOND_ADMIN ?? (await temp.create({ tag: 'set007', role: 'admin' }));
    const other = await openSecondAdmin(browser, creds, PANEL_PATHS.settings);
    try {
      const otherSettings = new SettingsPage(other.page);
      await otherSettings.waitReady();
      await expect(otherSettings.toggle('allowAgentCreate'), 'OFF in another browser too').not.toBeChecked();
    } finally {
      await other.page.context().close();
    }
  });

  test('TC-SET-008 - Save fails', async ({ settings, page }) => {
    await settings.open();
    await page.route('**/api/admin/policy', (route) => route.abort('internetdisconnected'));
    await settings.clickSwitch('allowLive');
    await expect(settings.errorToasts, 'error message').toBeVisible({ timeout: PANEL_TIMEOUTS.ui });
    await expect(settings.toggle('allowLive'), 'toggle goes back to its previous state (ON)').toBeChecked({ timeout: PANEL_TIMEOUTS.ui });
    await page.unroute('**/api/admin/policy');
    expect((await getPolicy()).allowLive, 'server still ON').toBe(true);
  });

  test('TC-SET-009 - Rapid toggling', async ({ settings, page }) => {
    await settings.open();
    for (let i = 0; i < 5; i++) await settings.clickSwitch('allowUploads');
    // Let every request finish.
    await page.waitForTimeout(5_000);
    const lastVisible = await settings.isOn('allowUploads');
    await settings.reload();
    await settings.waitReady();
    await expect(settings.toggle('allowUploads'), 'state after refresh = last visible state').toBeChecked({ checked: lastVisible });
    expect((await getPolicy()).allowUploads, 'server agrees with the page').toBe(lastVisible);
  });

  test('TC-SET-010 - Toggles are independent', async ({ settings }) => {
    await settings.open();
    await settings.setTo('allowLive', false);
    await settings.reload();
    await settings.waitReady();
    await expect(settings.toggle('allowLive')).not.toBeChecked();
    await expect(settings.toggle('allowUploads'), 'uploads unchanged').toBeChecked();
    await expect(settings.toggle('allowAgentCreate'), 'agent creation unchanged').toBeChecked();
  });

  test('TC-SET-011 - Two admins change the same toggle', async ({ settings, browser, temp }) => {
    await settings.open();
    const creds = SECOND_ADMIN ?? (await temp.create({ tag: 'set011', role: 'admin' }));
    const other = await openSecondAdmin(browser, creds, PANEL_PATHS.settings);
    try {
      const b = new SettingsPage(other.page);
      await b.waitReady();
      await expect(b.toggle('allowLive'), 'B sees ON').toBeChecked();

      // 1. Admin A turns it OFF
      await settings.setTo('allowLive', false);
      // 2. Admin B (stale page, still ON) turns it ON: B's switch shows ON, so B switches it off and on again.
      if (await b.isOn('allowLive')) {
        observe('Admin B’s page still showed ON after admin A turned it OFF (no live refresh).');
        expect((await b.flip('allowLive')).status()).toBeLessThan(300);
      }
      expect((await b.flip('allowLive')).status(), 'B turns it ON').toBeLessThan(300);

      // 3. Both refresh: last change wins.
      await settings.reload();
      await settings.waitReady();
      await b.reload();
      await b.waitReady();
      await expect(settings.toggle('allowLive'), 'A sees the last change (ON)').toBeChecked();
      await expect(b.toggle('allowLive'), 'B sees the last change (ON)').toBeChecked();
      expect((await getPolicy()).allowLive, 'server: ON').toBe(true);
    } finally {
      await other.page.context().close();
    }
  });

  test('TC-SET-012 - Toggles usable by keyboard and screen reader', async ({ settings, page }) => {
    await settings.open();
    for (const key of POLICY_KEYS) {
      const toggle = settings.toggle(key);
      await expect(toggle, `${key}: announced as a switch`).toHaveAttribute('role', 'switch');
      await expect(toggle, `${key}: has its label`).toHaveAttribute('aria-label', /.+/);
    }
    // Tab to the first toggle.
    await settings.toggle('allowAgentCreate').focus();
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');
    await expect(settings.toggle('allowAgentCreate'), 'reached with Tab').toBeFocused();
    const focusShown = await settings.toggle('allowAgentCreate').evaluate((el) => {
      const shows = (e: Element | null) => {
        if (!e) return false;
        const s = getComputedStyle(e);
        return (s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0) || s.boxShadow !== 'none';
      };
      return shows(el) || shows(el.nextElementSibling);
    });
    expect.soft(focusShown, 'focus is visible').toBe(true);

    const answer = settings.waitForApi('/api/admin/policy', 'PUT');
    await page.keyboard.press('Space');
    expect((await answer).status(), 'Space toggles and saves').toBeLessThan(300);
    await expect(settings.toggle('allowAgentCreate'), 'state announced: off').not.toBeChecked();
    observe('Screen-reader output checked through the accessibility attributes (role="switch", aria-label, checked state).');
  });
});
