import { expect, request, test, type APIRequestContext, type APIResponse } from '@playwright/test';
import { TIMEOUTS } from '../../login/support/config';
import { ADMIN, type Credentials } from '../../login/support/test-data';
import { TEST_USER_PREFIX } from '../../login/support/users-admin';

/**
 * Direct calls to the app's REST API (same calls the UI makes). Used to:
 *   - sign in quickly without the login form (fewer UI logins -> fewer rate limits),
 *   - read the data the dashboard is built from (users, audit log, ERP snapshot),
 *   - prepare throwaway users (create / suspend / promote / delete).
 * Every user created here has an email starting with TEST_USER_PREFIX ("pw.auto.").
 */

export interface ApiUser {
  id: string;
  name: string;
  email: string;
  role: 'admin' | 'user';
  status: string;
  provider: string;
}

export interface TestUser extends ApiUser {
  password: string;
}

export interface AuditEntry {
  id: string;
  ts: number;
  actor: string;
  role: string;
  action: string;
  detail: string;
}

export type Row = Record<string, unknown>;
export type Tables = Record<string, Row[]>;
export interface Snapshot {
  schema: string;
  tables: Tables;
}

export interface SignedIn {
  token: string;
  user: ApiUser;
}

const TEST_USER_PASSWORD = 'AutoTest#2026x';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

let api: APIRequestContext | undefined;
/** Admin token reused across tests until it stops working (e.g. after an admin logout). */
let adminCache: SignedIn | undefined;

async function client(): Promise<APIRequestContext> {
  api ??= await request.newContext({ baseURL: process.env.BASE_URL, timeout: TIMEOUTS.appWake });
  return api;
}

export const bearer = (token?: string): Record<string, string> => (token ? { Authorization: `Bearer ${token}` } : {});

/** POST /api/auth/login. "Too many requests" (429) is waited out and retried. */
export async function apiLogin(creds: Credentials): Promise<APIResponse> {
  const c = await client();
  for (let attempt = 1; ; attempt++) {
    const res = await c.post('/api/auth/login', { data: { email: creds.email, password: creds.password } });
    if (res.status() !== 429 || attempt >= 3) return res;
    const wait = TIMEOUTS.rateLimitWait * attempt;
    test.info().setTimeout(test.info().timeout + wait + 30_000);
    await sleep(wait);
  }
}

export async function signIn(creds: Credentials): Promise<SignedIn> {
  const res = await apiLogin(creds);
  expect(res.status(), `API sign-in for ${creds.email}: ${await res.text()}`).toBe(200);
  const body = await res.json();
  return { token: body.token, user: body.user };
}

export async function isTokenValid(token: string): Promise<boolean> {
  const res = await (await client()).get('/api/auth/me', { headers: bearer(token) });
  return res.status() === 200;
}

/** A working admin session (reused while the token is still accepted). */
export async function adminSession(): Promise<SignedIn> {
  if (adminCache && (await isTokenValid(adminCache.token))) return adminCache;
  adminCache = await signIn(ADMIN);
  return adminCache;
}

/** Any method, any token (or none) - for authorization tests. */
export async function rawRequest(method: string, path: string, token?: string, data?: unknown): Promise<APIResponse> {
  // A read that dies on the network (ECONNRESET, socket hang up - the hosted server drops connections now
  // and then) is sent again, up to 3 tries. Writes are never repeated.
  const tries = /^(GET|HEAD)$/i.test(method) ? 3 : 1;
  for (let attempt = 1; ; attempt++) {
    try {
      return await (await client()).fetch(path, { method, headers: bearer(token), data, failOnStatusCode: false });
    } catch (error) {
      if (attempt >= tries || !/ECONNRESET|socket hang up|ETIMEDOUT|EPIPE|ECONNREFUSED/i.test(String(error))) throw error;
      await new Promise((r) => setTimeout(r, 2_000 * attempt));
    }
  }
}

/** Records "Signed out" the way the app does on Log out (ends the user's sessions). */
export async function apiLogout(token: string): Promise<APIResponse> {
  return rawRequest('POST', '/api/auth/event', token, { action: 'logout', detail: 'Signed out' });
}

async function adminGet<T>(path: string): Promise<T> {
  const { token } = await adminSession();
  const res = await rawRequest('GET', path, token);
  expect(res.status(), `GET ${path}`).toBe(200);
  return res.json();
}

export const getUsers = async (): Promise<ApiUser[]> => (await adminGet<{ users: ApiUser[] }>('/api/users')).users;
export const getAudit = async (): Promise<AuditEntry[]> => (await adminGet<{ audit: AuditEntry[] }>('/api/admin/audit')).audit;
export const getSnapshot = (): Promise<Snapshot> => adminGet<Snapshot>('/api/data/snapshot');

/** IDs of the audit entries that exist now; pass to auditAddedSince() later. */
export async function auditMark(): Promise<Set<string>> {
  return new Set((await getAudit()).map((a) => a.id));
}

/** Audit entries added after `mark` was taken (newest first), optionally only for one actor. */
export async function auditAddedSince(mark: Set<string>, actor?: string): Promise<AuditEntry[]> {
  return (await getAudit()).filter(
    (a) => !mark.has(a.id) && (!actor || a.actor.toLowerCase() === actor.toLowerCase()),
  );
}

/** Creates an active throwaway user. Delete it with deleteTestUser() in a finally block. */
export async function createTestUser(tag: string, role: 'user' | 'admin' = 'user'): Promise<TestUser> {
  const email = `${TEST_USER_PREFIX}${tag}.${Date.now()}@example.com`;
  const { token } = await adminSession();
  const res = await rawRequest('POST', '/api/users', token, {
    name: `PW Auto ${tag}`,
    email,
    role,
    provider: 'email',
    password: TEST_USER_PASSWORD,
  });
  expect(res.status(), `create test user ${email}: ${await res.text()}`).toBeLessThan(300);
  const { user } = await res.json();
  return { ...user, password: TEST_USER_PASSWORD };
}

export async function updateUser(id: string, body: { status?: 'active' | 'suspended'; role?: 'admin' | 'user' }): Promise<void> {
  const { token } = await adminSession();
  const res = await rawRequest('PATCH', `/api/users/${id}`, token, body);
  expect(res.status(), `update user ${id} ${JSON.stringify(body)}: ${await res.text()}`).toBeLessThan(300);
}

export const suspendUser = (id: string) => updateUser(id, { status: 'suspended' });

/** Deletes a user created by these tests; never throws (used in cleanup). */
export async function deleteTestUser(user?: { id: string; email: string }): Promise<void> {
  if (!user || !user.email.startsWith(TEST_USER_PREFIX)) return; // only ever delete users the tests created
  try {
    const { token } = await adminSession();
    const res = await rawRequest('DELETE', `/api/users/${user.id}`, token);
    if (res.status() >= 300 && res.status() !== 404) throw new Error(`${res.status()} ${await res.text()}`);
  } catch (error) {
    test.info().annotations.push({ type: 'cleanup', description: `Could not delete ${user.email}: ${error}` });
  }
}
