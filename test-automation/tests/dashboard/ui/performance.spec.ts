import { test, expect, observe } from '../support/fixtures';
import { trackPageErrors } from '../../login/support/network';
import { DASH_TIMEOUTS } from '../support/dashboard-config';

test.describe('Dashboard UI - Performance', () => {
  test('TC-069 - Dashboard load time and console errors', async ({ page, adminDashboard }) => {
    await adminDashboard.openAsAdmin(); // warms the server
    const pageErrors = trackPageErrors(page);
    const consoleErrors: string[] = [];
    page.on('console', (m) => {
      if (m.type() === 'error') consoleErrors.push(m.text());
    });
    const failedApiCalls: string[] = [];
    page.on('response', (r) => {
      if (r.url().includes('/api/') && (r.status() < 200 || r.status() >= 300)) {
        failedApiCalls.push(`${r.status()} ${r.request().method()} ${new URL(r.url()).pathname}`);
      }
    });

    const times: number[] = [];
    for (let i = 0; i < 3; i++) {
      const started = Date.now();
      await page.reload();
      await adminDashboard.waitReady();
      await expect(adminDashboard.signalCount('receivables')).toHaveText(/\d/);
      times.push(Date.now() - started);
    }
    observe(`Load times: ${times.map((t) => `${t} ms`).join(', ')}`);

    for (const [i, t] of times.entries()) {
      expect.soft(t, `reload ${i + 1} usable within ${DASH_TIMEOUTS.loadBudget} ms`).toBeLessThan(DASH_TIMEOUTS.loadBudget);
    }
    expect(consoleErrors, 'no console errors').toEqual([]);
    expect(pageErrors, 'no uncaught errors').toEqual([]);
    expect(failedApiCalls, 'every API call returns 200').toEqual([]);
  });
});
