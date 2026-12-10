import { expect, test, type APIResponse } from '@playwright/test';
import { TIMEOUTS } from '../../login/support/config';
import { TEST_USER_PREFIX } from '../../login/support/users-admin';
import {
  adminSession,
  getUsers,
  rawRequest,
  updateUser,
  type ApiUser,
  type TestUser,
} from '../../dashboard/support/admin-api';

/**
 * REST helpers for the Users tests, on top of tests/dashboard/support/admin-api.ts
 * (sign-in, raw requests, audit log). Every user created here has an email starting with
 * TEST_USER_PREFIX ("pw.auto."), and only such users are ever deleted.
 */

export { TEST_USER_PREFIX };

/** A user as GET /api/users returns it. */
export interface AdminUser extends ApiUser {
  lastLogin?: number | null;
  createdAt?: number;
}

/** Meets the app's rule: at least 10 characters with a letter and a number. */
export const TEST_PASSWORD = 'AutoTest#2026x';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
let serial = 0;

/** A unique throwaway email: pw.auto.<tag>.<time><n>@example.com */
export function testEmail(tag: string): string {
  return `${TEST_USER_PREFIX}${tag}.${Date.now()}${++serial}@example.com`.toLowerCase();
}

export const listUsers = async (): Promise<AdminUser[]> => (await getUsers()) as AdminUser[];

export async function findUser(email: string): Promise<AdminUser | undefined> {
  const wanted = email.trim().toLowerCase();
  return (await listUsers()).find((u) => u.email.toLowerCase() === wanted);
}

/** Every user whose email matches `email` (case-insensitive) - to catch duplicates. */
export async function usersWithEmail(email: string): Promise<AdminUser[]> {
  const wanted = email.trim().toLowerCase();
  return (await listUsers()).filter((u) => u.email.toLowerCase() === wanted);
}

/** Any request as the admin; "Too many requests" (429) is waited out and retried. */
export async function adminRequest(method: string, path: string, data?: unknown): Promise<APIResponse> {
  for (let attempt = 1; ; attempt++) {
    const { token } = await adminSession();
    const res = await rawRequest(method, path, token, data);
    if (res.status() !== 429 || attempt >= 3) return res;
    const wait = TIMEOUTS.rateLimitWait * attempt;
    test.info().setTimeout(test.info().timeout + wait + 30_000);
    await sleep(wait);
  }
}

export interface NewUser {
  tag: string;
  name?: string;
  email?: string;
  role?: 'user' | 'admin';
  provider?: 'email' | 'google' | 'apple';
  password?: string;
  status?: 'active' | 'suspended';
}

/** POST /api/users without checking the answer (for validation tests). */
export async function postUser(body: Record<string, unknown>): Promise<APIResponse> {
  return adminRequest('POST', '/api/users', body);
}

/** Creates a throwaway user through the API. Delete it afterwards (the `temp` fixture does). */
export async function createUser(options: NewUser): Promise<TestUser> {
  const email = options.email ?? testEmail(options.tag);
  const password = options.password ?? TEST_PASSWORD;
  const res = await postUser({
    name: options.name ?? `PW Auto ${options.tag}`,
    email,
    role: options.role ?? 'user',
    provider: options.provider ?? 'email',
    password,
  });
  expect(res.status(), `create test user ${email}: ${await res.text()}`).toBeLessThan(300);
  const { user } = await res.json();
  if (options.status === 'suspended') await updateUser(user.id, { status: 'suspended' });
  return { ...user, status: options.status ?? user.status, password };
}

export async function patchUser(id: string, body: Record<string, unknown>): Promise<APIResponse> {
  return adminRequest('PATCH', `/api/users/${id}`, body);
}

export async function resetPasswordApi(id: string): Promise<APIResponse> {
  return adminRequest('POST', `/api/users/${id}/reset-password`);
}

/** Deletes a user created by these tests; never throws (used in cleanup). */
export async function deleteUserByEmail(email: string): Promise<void> {
  if (!email.toLowerCase().startsWith(TEST_USER_PREFIX)) return; // only ever delete users the tests created
  try {
    for (const user of await usersWithEmail(email)) {
      const res = await adminRequest('DELETE', `/api/users/${user.id}`);
      if (res.status() >= 300 && res.status() !== 404) throw new Error(`${res.status()} ${await res.text()}`);
    }
  } catch (error) {
    test.info().annotations.push({ type: 'cleanup', description: `Could not delete ${email}: ${error}` });
  }
}

/** Deletes users left by earlier runs that did not clean up, so lists match the seed data. */
export async function deleteLeftoverTestUsers(): Promise<void> {
  for (const user of await listUsers()) {
    if (user.email.toLowerCase().startsWith(TEST_USER_PREFIX)) await deleteUserByEmail(user.email);
  }
}

/** Seed users (everything not created by the tests). */
export async function seedUsers(): Promise<AdminUser[]> {
  return (await listUsers()).filter((u) => !u.email.toLowerCase().startsWith(TEST_USER_PREFIX));
}

/** What the page's search does: trimmed, case-insensitive "includes" on name or email. */
export function matchesSearch(user: AdminUser, query: string): boolean {
  const q = query.trim().toLowerCase();
  return !q || user.name.toLowerCase().includes(q) || user.email.toLowerCase().includes(q);
}

/** Emails of the users the page should show for a search / role / status combination. */
export async function expectedEmails(filter: {
  search?: string;
  role?: 'admin' | 'user';
  status?: 'active' | 'suspended';
}): Promise<string[]> {
  return (await listUsers())
    .filter(
      (u) =>
        matchesSearch(u, filter.search ?? '') &&
        (!filter.role || u.role === filter.role) &&
        (!filter.status || u.status === filter.status),
    )
    .map((u) => u.email.toLowerCase())
    .sort();
}

/** "1 user", "0 users", "7 users" - the page's count label. */
export const countLabel = (n: number) => `${n} ${n === 1 ? 'user' : 'users'}`;
