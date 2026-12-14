import { test, expect, newCleanPage, observe, openAppAs } from '../support/fixtures';
import { ADMIN, USER } from '../../login/support/test-data';
import { LoginPage } from '../../login/support/login.page';
import { adminSession } from '../../dashboard/support/admin-api';
import { noteResponse, postRecord } from '../support/panels-api';
import { PANEL_IDS, PANEL_PATHS, PANEL_TEXT, PANEL_TIMEOUTS, PANELS } from '../support/panels-config';

/** Common > Access control (TC-COM-009..011): who may open the three panels, and what errors reveal. */
const ADMIN_API = /\/api\/(users|admin\/)/;

test.describe('Common - Access control', () => {
  test('TC-COM-009 - User role cannot open any of the 3 admin panels', async ({ browser }) => {
    const { page } = await openAppAs(browser, USER, PANEL_PATHS.chat);
    const adminData: string[] = [];
    page.on('response', (r) => {
      if (ADMIN_API.test(new URL(r.url()).pathname) && r.status() < 300) adminData.push(`${r.status()} ${r.url()}`);
    });
    try {
      for (const panel of PANELS) {
        await page.goto(panel.path);
        await expect(
          page.getByTestId(PANEL_IDS.accessDenied).or(page.getByTestId(PANEL_IDS.composer)).first(),
          `${panel.label}: access denied or back to the chat workspace`,
        ).toBeVisible({ timeout: PANEL_TIMEOUTS.ready });
        await expect(page.getByTestId(PANEL_IDS.nav), `${panel.label}: admin sidebar never renders`).toHaveCount(0);
        await expect(page.getByTestId(PANEL_IDS.layout)).toHaveCount(0);
      }
      expect(adminData, 'no admin API data in the network').toEqual([]);
    } finally {
      await page.context().close();
    }
  });

  test('TC-COM-010 - Open admin panels without logging in', async ({ browser }) => {
    const page = await newCleanPage(browser);
    try {
      for (const panel of PANELS) {
        await page.goto(panel.path);
        await expect(page.getByTestId(PANEL_IDS.loginEmail), `${panel.label}: redirected to login`).toBeVisible({ timeout: PANEL_TIMEOUTS.ready });
        await expect(page.getByTestId(PANEL_IDS.layout)).toHaveCount(0);
      }
      // After admin login: the requested panel or the Dashboard.
      await page.goto(PANELS[1].path);
      await new LoginPage(page).loginAs(ADMIN);
      await expect(page.getByTestId(PANEL_IDS.layout)).toBeVisible({ timeout: PANEL_TIMEOUTS.ready });
      const hash = new URL(page.url()).hash;
      expect(['#admin', PANELS[1].hash], `lands on the requested panel or the Dashboard (${hash})`).toContain(hash);
      observe(`After signing in from ${PANELS[1].hash} the admin landed on ${hash}.`);
    } finally {
      await page.context().close();
    }
  });

  test('TC-COM-011 - Error responses do not leak internals', async ({ playwright, erpData }) => {
    const { token } = await adminSession();
    const ctx = await playwright.request.newContext({ baseURL: process.env.BASE_URL });
    try {
      const auth = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
      const answers = [
        ['malformed JSON on Add record', await ctx.post('/api/data/records', { headers: auth, data: '{"table": "companies", "record": {', failOnStatusCode: false })],
        ['malformed JSON on Settings save', await ctx.put('/api/admin/policy', { headers: auth, data: '{allowLive:', failOnStatusCode: false })],
        ['unknown collection on Add record', await ctx.post('/api/data/records', { headers: auth, data: { table: '../../etc', record: {} }, failOnStatusCode: false })],
        ['invalid record id on delete', await ctx.delete('/api/data/records/companies/%00%27%22', { headers: auth, failOnStatusCode: false })],
        ['invalid audit query', await ctx.get('/api/admin/audit?limit=abc&page[$gt]=', { headers: auth, failOnStatusCode: false })],
      ] as const;
      for (const [what, res] of answers) {
        const body = await noteResponse(what, res);
        expect.soft(body, `${what}: no stack trace, connection string, path or env value`).not.toMatch(PANEL_TEXT.technicalLeak);
      }
      const bad = await postRecord('companies', { company_id: '' });
      expect.soft(await noteResponse('empty company', bad), 'validation error is clean').not.toMatch(PANEL_TEXT.technicalLeak);
    } finally {
      await ctx.dispose();
    }

    // UI: the message shown for a failed save is friendly.
    await erpData.open();
    await erpData.openCollection('Companies');
    await erpData.openAddRecord();
    await erpData.form.submit();
    const shown = `${await erpData.form.banner.innerText().catch(() => '')} ${Object.values(await erpData.form.errors()).join(' ')}`;
    expect(shown.trim(), 'an error is shown').not.toBe('');
    expect(shown, 'friendly message, no internals').not.toMatch(PANEL_TEXT.technicalLeak);
  });
});
