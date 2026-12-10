import { request } from '@playwright/test';
import { test, expect, observe } from '../support/fixtures';
import { USER } from '../../login/support/test-data';
import { adminSession, apiLogin, apiLogout, rawRequest, signIn } from '../../dashboard/support/admin-api';
import { adminRequest, findUser, postUser, TEST_PASSWORD, testEmail, usersWithEmail } from '../support/users-api';
import { USERS_TEXT } from '../support/users-config';

/** Fields that must never be sent to the browser. */
const SECRET_FIELDS = /"(password|passwordHash|hash|salt|resetToken|tempPassword|temporaryPassword|refreshToken|secret)"\s*:/i;

test.describe('Users - Security / API', () => {
  test('TC-USR-149 - Users API without auth', async () => {
    const res = await rawRequest('GET', '/api/users');

    expect(res.status(), '401 Unauthorized').toBe(401);
    expect(await res.text(), 'no data returned').not.toMatch(/"users"\s*:|@/);
  });

  test('TC-USR-150 - Admin APIs with User-role token', async ({ temp }) => {
    const target = await temp.create({ tag: 'user-token-target' });
    const { token } = await signIn(USER);
    const newEmail = testEmail('user-token-create');
    temp.track(newEmail);

    const calls = [
      ['list', 'GET', '/api/users', undefined],
      ['create', 'POST', '/api/users', { name: 'PW Auto Hacker', email: newEmail, role: 'admin', provider: 'email', password: TEST_PASSWORD }],
      ['update', 'PATCH', `/api/users/${target.id}`, { role: 'admin' }],
      ['reset password', 'POST', `/api/users/${target.id}/reset-password`, undefined],
      ['delete', 'DELETE', `/api/users/${target.id}`, undefined],
    ] as const;
    for (const [what, method, path, body] of calls) {
      const res = await rawRequest(method, path, token, body);
      expect(res.status(), `${what} with a User-role token`).toBe(403);
    }
    expect(await usersWithEmail(newEmail), 'nothing created').toHaveLength(0);
    const after = await findUser(target.email);
    expect({ role: after?.role, exists: !!after }, 'target unchanged').toEqual({ role: 'user', exists: true });
  });

  test('TC-USR-151 - No sensitive fields in API response', async ({ page, usersPage }) => {
    const bodies: string[] = [];
    page.on('response', async (r) => {
      if (new URL(r.url()).pathname === '/api/users') bodies.push(await r.text().catch(() => ''));
    });

    await usersPage.openAsAdmin();
    await usersPage.reload();

    expect(bodies.length, 'users list response seen in the Network tab').toBeGreaterThan(0);
    for (const body of bodies) {
      expect(body, 'no password hash, reset tokens or secrets').not.toMatch(SECRET_FIELDS);
      expect(body, 'no bcrypt / argon hashes').not.toMatch(/\$2[aby]\$\d{2}\$|\$argon2/);
    }
  });

  test('TC-USR-152 - NoSQL injection', async ({ temp }) => {
    const target = await temp.create({ tag: 'nosql' });
    const total = (await (await adminRequest('GET', '/api/users')).json()).users.length;

    // Search / filter parameters with Mongo operators
    for (const query of ['?q[$ne]=x', '?search[$regex]=.*', '?email[$gt]=', '?role[$ne]=admin']) {
      const res = await adminRequest('GET', `/api/users${query}`);
      expect(res.status(), `${query}: no server error`).toBeLessThan(500);
      if (res.status() === 200) {
        const users = (await res.json()).users ?? [];
        expect(users.length, `${query}: no extra data returned`).toBeLessThanOrEqual(total);
      }
    }
    // User id parameter with operators
    for (const id of ['{"$ne":null}', '{"$gt":""}', '[$ne]=1']) {
      const res = await adminRequest('PATCH', `/api/users/${encodeURIComponent(id)}`, { name: 'PW Auto Injected' });
      expect([400, 404], `id ${id} treated as a plain string or rejected (${res.status()})`).toContain(res.status());
    }
    // Operators inside the body
    const res = await adminRequest('PATCH', `/api/users/${target.id}`, { name: { $ne: null }, role: { $gt: '' } });
    expect(res.status(), 'operator objects in the body are rejected').toBeGreaterThanOrEqual(400);
    expect(res.status()).toBeLessThan(500);
    const after = await findUser(target.email);
    expect({ name: after?.name, role: after?.role }, 'target unchanged').toEqual({ name: target.name, role: 'user' });
    const injected = (await (await adminRequest('GET', '/api/users')).json()).users.filter((u: { name: string }) => u.name === 'PW Auto Injected');
    expect(injected, 'no user renamed by an injected id').toEqual([]);
  });

  test('TC-USR-153 - Mass assignment on create/update', async ({ temp }) => {
    const email = temp.email('mass');
    const created = await postUser({
      name: 'PW Auto Mass',
      email,
      role: 'user',
      provider: 'email',
      password: TEST_PASSWORD,
      status: 'suspended',
      lastLogin: 1,
      chats: 99,
      createdAt: 1,
      id: 'pw-forced-id',
      isAdmin: true,
    });
    expect(created.status(), `create: ${await created.text()}`).toBeLessThan(300);
    const user = (await findUser(email))!;
    expect(user.status, 'status not settable on create').toBe('active');
    expect(user.role).toBe('user');
    expect(user.id, 'id not settable').not.toBe('pw-forced-id');
    expect(user.lastLogin ?? null, 'lastLogin not settable').toBeNull();

    // Invalid role rejected
    const badRole = await postUser({ name: 'PW Auto Bad Role', email: temp.email('mass-role'), role: 'superadmin', provider: 'email', password: TEST_PASSWORD });
    expect(badRole.status(), 'invalid role rejected (create)').toBe(400);
    const patchRole = await adminRequest('PATCH', `/api/users/${user.id}`, { role: 'superadmin' });
    expect(patchRole.status(), 'invalid role rejected (update)').toBe(400);

    // Extra fields on update ignored. (Email is a normal editable field now - see TC-USR-099 - so it
    // is not part of this check.)
    const patched = await adminRequest('PATCH', `/api/users/${user.id}`, {
      name: 'PW Auto Mass 2',
      provider: 'google',
      password: 'Hijack12345',
      lastLogin: 1,
      chats: 5,
    });
    expect(patched.status(), 'update with extra fields').toBeLessThan(500);
    const after = (await findUser(email))!;
    expect(after, 'user still found by its email').toBeDefined();
    expect(after.provider, 'provider not settable').toBe('email');
    expect(after.lastLogin ?? null, 'lastLogin not settable').toBeNull();
    expect((await apiLogin({ email, password: 'Hijack12345' })).status(), 'password not settable through update').not.toBe(200);
  });

  test('TC-USR-154 - Server-side validation', async ({ temp }) => {
    const cases: [string, Record<string, unknown>][] = [
      ['invalid email', { name: 'PW Auto Val', email: 'not-an-email', password: TEST_PASSWORD }],
      ['weak password', { name: 'PW Auto Val', email: temp.email('val-pw'), password: 'short1' }],
      ['letters-only password', { name: 'PW Auto Val', email: temp.email('val-letters'), password: 'abcdefghijkl' }],
      ['empty name', { name: '', email: temp.email('val-name'), password: TEST_PASSWORD }],
      ['blank name', { name: '   ', email: temp.email('val-blank'), password: TEST_PASSWORD }],
      ['missing email', { name: 'PW Auto Val', password: TEST_PASSWORD }],
    ];
    for (const [what, body] of cases) {
      const res = await postUser({ role: 'user', provider: 'email', ...body });
      const text = await res.text();
      expect(res.status(), `${what}: 400 (${text})`).toBe(400);
      expect(text, `${what}: validation message`).toMatch(/required|valid|password|name|email|characters/i);
      if (typeof body.email === 'string') expect(await usersWithEmail(body.email), `${what}: nothing created`).toHaveLength(0);
    }
  });

  test('TC-USR-155 - Invalid / non-existent user id', async () => {
    for (const id of ['000000000000000000000000', 'u_doesnotexist', 'not-a-valid-id!!', '%00', 'a'.repeat(300)]) {
      for (const [method, body] of [['PATCH', { name: 'PW Auto X' }], ['DELETE', undefined]] as const) {
        const res = await adminRequest(method, `/api/users/${encodeURIComponent(id)}`, body);
        const text = await res.text();
        expect([400, 404], `${method} ${id.slice(0, 30)}: 404 or 400 (${res.status()})`).toContain(res.status());
        expect(text, 'clean message').not.toMatch(USERS_TEXT.technicalLeak);
      }
    }
  });

  test('TC-USR-156 - No stack traces in errors', async () => {
    const { token } = await adminSession();
    const base = process.env.BASE_URL!;
    const ctx = await request.newContext({ baseURL: base });
    try {
      const responses = [
        await rawRequest('PATCH', '/api/users/%E0%A4%A', token, { name: 'x' }),
        await rawRequest('DELETE', '/api/users/' + encodeURIComponent('{"$where":"1"}'), token),
        await ctx.post('/api/users', {
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          data: '{"name": "broken json", ',
          failOnStatusCode: false,
        }),
        await ctx.patch('/api/users/x', {
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          data: '{{{{',
          failOnStatusCode: false,
        }),
      ];
      for (const res of responses) {
        const text = await res.text();
        expect(text, `${res.url()}: no stack trace, DB names or file paths`).not.toMatch(USERS_TEXT.technicalLeak);
        // A malformed URL can be refused by the hosting edge (Cloudflare "error code: 52x") before it
        // reaches the app. That page has no app details, so it is recorded instead of failed.
        // Cloudflare's 52x codes are made by Cloudflare itself (plain text for curl, an HTML page for browsers).
        const headers = res.headers();
        const edgeError =
          res.status() >= 520 && res.status() <= 530 && (/cloudflare/i.test(headers['server'] ?? '') || 'cf-ray' in headers);
        if (edgeError) {
          observe(`${res.url()}: refused by the hosting edge (Cloudflare ${res.status()}), not by the app.`);
          continue;
        }
        expect(res.status(), `${res.url()}: handled as a client error`).toBeLessThan(500);
      }
    } finally {
      await ctx.dispose();
    }
  });

  test('TC-USR-157 - Token replay after logout', async ({ temp }) => {
    // A throwaway admin logs out, so other tests keep their admin session.
    const admin = await temp.create({ tag: 'replay', role: 'admin' });
    const { token } = await signIn(admin);
    expect((await rawRequest('GET', '/api/users', token)).status(), 'token works before logout').toBe(200);

    await apiLogout(token);

    await expect
      .poll(async () => (await rawRequest('GET', '/api/users', token)).status(), { message: 'old token no longer valid', timeout: 10_000 })
      .toBe(401);
  });

  test('TC-USR-158 - HTTPS enforced', async () => {
    const url = new URL(process.env.BASE_URL!);
    test.skip(url.protocol !== 'https:', 'BASE_URL is not HTTPS');
    const ctx = await request.newContext();
    try {
      const res = await ctx.get(`http://${url.host}/`, { maxRedirects: 0, failOnStatusCode: false });
      expect([301, 302, 307, 308], `http answers with a redirect (${res.status()})`).toContain(res.status());
      expect(res.headers()['location'] ?? '', 'redirects to HTTPS').toMatch(/^https:\/\//);
      const hsts = res.headers()['strict-transport-security'];
      if (!hsts) observe('No Strict-Transport-Security header on the redirect.');
    } finally {
      await ctx.dispose();
    }
  });

  test('TC-USR-159 - Rate limiting on sensitive actions', async ({ temp }) => {
    test.setTimeout(300_000);
    const target = await temp.create({ tag: 'rate' });
    const { token } = await adminSession();

    // 50 rapid reset-password requests
    const resets = await Promise.all(
      Array.from({ length: 50 }, () => rawRequest('POST', `/api/users/${target.id}/reset-password`, token)),
    );
    // 50 rapid create-user requests (each with its own throwaway email, all cleaned up)
    const creates = await Promise.all(
      Array.from({ length: 50 }, (_, i) => {
        const email = temp.email(`rate-create${i}`);
        return rawRequest('POST', '/api/users', token, { name: `PW Auto Rate ${i}`, email, role: 'user', provider: 'email', password: TEST_PASSWORD });
      }),
    );

    const statuses = (list: { status(): number }[]) => list.map((r) => r.status());
    const resetStatuses = statuses(resets);
    const createStatuses = statuses(creates);
    observe(`reset-password: ${summary(resetStatuses)}; create-user: ${summary(createStatuses)}.`);
    expect(resetStatuses, 'reset-password requests throttled (429) after the limit').toContain(429);
    expect(createStatuses, 'create-user requests throttled (429) after the limit').toContain(429);
    expect([...resetStatuses, ...createStatuses].filter((s) => s >= 500), 'server stays stable (no 5xx)').toEqual([]);
    expect((await rawRequest('GET', '/api/auth/me', token)).status(), 'server still answers').toBeLessThan(500);
  });
});

function summary(statuses: number[]): string {
  const counts = statuses.reduce<Record<number, number>>((acc, s) => ({ ...acc, [s]: (acc[s] ?? 0) + 1 }), {});
  return Object.entries(counts)
    .map(([s, n]) => `${n}x ${s}`)
    .join(', ');
}
