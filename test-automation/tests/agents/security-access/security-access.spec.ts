import type { APIResponse } from '@playwright/test';
import { test, expect, observe, openAppAs } from '../support/fixtures';
import { USER } from '../../login/support/test-data';
import { adminSession, apiLogout, rawRequest, signIn } from '../../dashboard/support/admin-api';
import { AGENTS_IDS, AGENTS_PATHS, AGENTS_TIMEOUTS, SEED_AGENTS } from '../support/agents-config';
import { readWorkspace } from '../support/workspace';

const { acme, globex } = SEED_AGENTS;

/**
 * The app has no agents API (agents live in the browser). The API cases check that agent
 * requests are refused and never succeed; the status the server gives is recorded in the report.
 */
async function expectRefused(res: APIResponse, allowed: number[], what: string): Promise<void> {
  const body = await res.text();
  test.info().annotations.push({ type: 'response', description: `${what}: ${res.status()} ${body.slice(0, 120)}` });
  expect(res.status(), `${what}: refused (${allowed.join('/')})`).not.toBeLessThan(400);
  expect(allowed, `${what}: status ${res.status()}`).toContain(res.status());
  expect(body, `${what}: no agent data returned`).not.toMatch(/"agents?"\s*:|Acme Manufacturing|instructions/i);
}

test.describe('Security & access', () => {
  test.describe('Roles', () => {
    test('SEC-01 - Non-admin cannot open admin Agents panel', async ({ browser }) => {
      const { page } = await openAppAs(browser, USER, AGENTS_PATHS.adminAgents);
      try {
        await expect(page.getByTestId(AGENTS_IDS.accessDenied), 'access denied').toBeVisible({ timeout: AGENTS_TIMEOUTS.ready });
        await expect(page.getByTestId(AGENTS_IDS.adminTable), 'no admin data shown').toHaveCount(0);

        // The sheet's URL form: /admin#agents
        await page.goto('/admin#agents');
        await expect(page.getByTestId(AGENTS_IDS.adminTable), '/admin#agents: no admin data shown').toHaveCount(0, { timeout: AGENTS_TIMEOUTS.ui });

        await page.goto(AGENTS_PATHS.chat);
        await expect(page.getByTestId(AGENTS_IDS.composer)).toBeVisible({ timeout: AGENTS_TIMEOUTS.ready });
        await expect(page.getByTestId(AGENTS_IDS.navAdminConsole), 'Admin console link hidden in sidebar').toHaveCount(0);
      } finally {
        await page.context().close();
      }
    });

    test('SEC-02 - Non-admin cannot delete via API', async ({ agentsList }) => {
      const { token } = await signIn(USER);

      const res = await rawRequest('DELETE', `/api/agents/${acme.id}`, token);

      await expectRefused(res, [401, 403, 404], 'DELETE /api/agents/{id} with a user token');
      await agentsList.openAsAdmin(AGENTS_PATHS.agents);
      await agentsList.waitReady();
      await expect(agentsList.cardById(acme.id), 'agent not deleted').toBeVisible();
      observe('Agents are stored in each browser; there is no server endpoint that could delete them.');
    });
  });

  test.describe('Auth', () => {
    test('SEC-03 - API calls without token', async () => {
      for (const [method, path] of [
        ['GET', '/api/agents'],
        ['GET', `/api/agents/${acme.id}`],
        ['DELETE', `/api/agents/${acme.id}`],
      ] as const) {
        // Agents live in the browser, so these routes don't exist on the server: 404 also refuses without leaking data.
        await expectRefused(await rawRequest(method, path), [401, 404], `${method} ${path} without Authorization`);
      }
      // A real protected route must answer 401 without a token.
      await expectRefused(await rawRequest('GET', '/api/users'), [401], 'GET /api/users without Authorization');
    });

    test('SEC-04 - Session expired', async ({ page, adminAgents, agentDetail }) => {
      const session = await adminAgents.openAsAdmin(AGENTS_PATHS.adminAgents);
      await adminAgents.waitReady();

      // 1. Expire the token (the server ends the session)
      expect((await apiLogout(session.token)).status(), 'token ended on the server').toBeLessThan(300);

      // 2a. Click Delete
      await adminAgents.deleteButton(globex.name).click();
      if (await adminAgents.confirmModal.isVisible()) await adminAgents.confirmButton.click();
      await expect(adminAgents.loginEmail, 'redirected to login').toBeVisible({ timeout: AGENTS_TIMEOUTS.ui });
      expect((await readWorkspace(page)).agents.some((a) => a.id === globex.id), 'delete not performed').toBe(true);

      // 2b. Click Open (fresh admin page, token expired again)
      const again = await adminSession();
      await adminAgents.signInAgain(again, AGENTS_PATHS.adminAgents);
      await adminAgents.waitReady();
      await apiLogout(again.token);
      await adminAgents.openButton(acme.name).click();
      await expect(adminAgents.loginEmail, 'Open: redirected to login').toBeVisible({ timeout: AGENTS_TIMEOUTS.ui });
      await expect(agentDetail.instructions, 'Open: agent data not shown').toBeHidden();
    });
  });

  test.describe('Access', () => {
    test('SEC-05 - Agent id tampering', async ({ browser }) => {
      // Acme is owned by the admin; open it directly as a normal user.
      const { page } = await openAppAs(browser, USER, AGENTS_PATHS.agent(acme.id));
      try {
        await expect(
          page.getByTestId(AGENTS_IDS.accessDenied).or(page.getByTestId(AGENTS_IDS.notFound)),
          '403 / 404 page',
        ).toBeVisible({ timeout: AGENTS_TIMEOUTS.ui });
        await expect(page.getByTestId(AGENTS_IDS.instructions), 'no data leaked: instructions').toHaveCount(0);
        await expect(page.getByTestId(AGENTS_IDS.docRow), 'no data leaked: documents').toHaveCount(0);

        await page.goto(AGENTS_PATHS.agent(acme.id, 'knowledge'));
        await expect(page.getByTestId(AGENTS_IDS.docRow), 'Knowledge tab: no data leaked').toHaveCount(0, { timeout: AGENTS_TIMEOUTS.ui });
      } finally {
        await page.context().close();
      }
    });
  });
});
