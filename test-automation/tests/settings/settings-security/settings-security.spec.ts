import { test, expect, observe } from '../../admin-common/support/fixtures';
import { USER } from '../../login/support/test-data';
import {
  adminRequest,
  auditMark,
  expectRefused,
  getPolicy,
  isCleanPolicy,
  putPolicy,
  tokenOf,
  waitForAudit,
} from '../../admin-common/support/panels-api';
import { POLICY_KEYS } from '../../admin-common/support/panels-config';

/** Settings > Settings security (TC-SET-033..037): who may change the permissions, and how. */
test.describe('Settings - Settings security', () => {
  test.beforeEach(async ({ policy }) => {
    await policy.remember();
  });

  test('TC-SET-033 - User role cannot change settings via API', async ({ policy }) => {
    await policy.set({ allowAgentCreate: false });
    const res = await putPolicy({ allowAgentCreate: true }, await tokenOf(USER));
    await expectRefused(res, [403], 'PUT /api/admin/policy with a user token');
    expect((await getPolicy()).allowAgentCreate, 'settings unchanged').toBe(false);
  });

  test('TC-SET-034 - No token on settings API', async ({ policy }) => {
    const before = await policy.remember();
    const res = await putPolicy({ allowLive: !before.allowLive }, null);
    await expectRefused(res, [401], 'PUT /api/admin/policy without a token');
    expect(await getPolicy(), 'settings unchanged').toEqual(before);
  });

  test('TC-SET-035 - Invalid settings payload', async ({ policy }) => {
    const before = await policy.remember();
    const payloads: unknown[] = [
      { allowLive: 'yes' },
      { allowLive: null },
      { allowLive: 123 },
      { $set: { allowLive: false, allowUploads: false } },
      { allowUploads: before.allowUploads, isAdmin: true },
    ];
    for (const body of payloads) {
      const res = await putPolicy(body);
      const text = await res.text();
      test.info().annotations.push({ type: 'response', description: `${JSON.stringify(body)} -> ${res.status()} ${text.slice(0, 120)}` });
      const onlyUnknownKey = 'isAdmin' in (body as object);
      if (!onlyUnknownKey) expect(res.status(), `${JSON.stringify(body)}: 400`).toBe(400);
      const me = await (await adminRequest('GET', '/api/auth/me')).json();
      const stored = me.policy ?? me.user?.policy ?? {};
      expect(isCleanPolicy(stored), `${JSON.stringify(body)}: stored values stay true/false, unknown keys ignored`).toBe(true);
    }
    expect(await getPolicy(), 'no setting changed by an invalid payload').toEqual(before);
  });

  test('TC-SET-036 - Toggle changes are audited', async ({ settings }) => {
    await settings.open();
    for (const key of POLICY_KEYS) {
      const mark = await auditMark();
      const was = await settings.isOn(key);
      const res = await settings.flip(key);
      expect(res.status(), `${key} saved`).toBeLessThan(300);
      const entry = await waitForAudit(mark, (a) => a.detail.includes(key) || new RegExp(key.replace(/^allow/, ''), 'i').test(a.detail), `${key} change`);
      expect(entry.actor.toLowerCase(), 'actor').toBe(settings.adminEmail.toLowerCase());
      expect(entry.detail, 'new value in the detail').toMatch(was ? /off|false|disabled/i : /on|true|enabled/i);
      // Put it back (also audited).
      await settings.flip(key);
    }
  });

  test('TC-SET-037 - Cross-site request rejected', async ({ playwright, policy }) => {
    const before = await policy.remember();
    const ctx = await playwright.request.newContext({ baseURL: process.env.BASE_URL });
    try {
      const res = await ctx.put('/api/admin/policy', {
        headers: { Origin: 'https://evil.example.com', Referer: 'https://evil.example.com/' },
        data: { allowLive: !before.allowLive },
        failOnStatusCode: false,
      });
      await expectRefused(res, [401, 403], 'PUT /api/admin/policy from another origin without a valid token');
      expect(await getPolicy(), 'settings unchanged').toEqual(before);
      observe('The API uses a Bearer token (no cookies), so another site cannot send it along; replay without the token is refused.');
    } finally {
      await ctx.dispose();
    }
  });
});
