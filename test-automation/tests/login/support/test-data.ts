/**
 * Test data. Credentials come from .env (loaded by playwright.config.ts).
 */

export interface Credentials {
  email: string;
  password: string;
}

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is missing in .env`);
  return value;
}

export const ADMIN: Credentials = {
  email: requireEnv('ADMIN_USERNAME'),
  password: requireEnv('ADMIN_PASSWORD'),
};

export const USER: Credentials = {
  email: requireEnv('USER_USERNAME'),
  password: requireEnv('USER_PASSWORD'),
};

/** Idle time after which the app ends the session (TC_ROLE_06). Test skips when absent. */
export const SESSION_TIMEOUT_MINUTES = process.env.SESSION_TIMEOUT_MINUTES
  ? Number(process.env.SESSION_TIMEOUT_MINUTES)
  : undefined;

export const WRONG_PASSWORD = 'Wrong#Passw0rd!';
export const UNREGISTERED_EMAIL = `not.registered.${Date.now()}@example.com`;

export const INVALID_EMAILS = ['admin', 'admin@', '@test.com', 'admin@test', 'admin test@x.com'];

/** Flips the case of every letter: "Pass1" -> "pASS1". */
export function swapCase(value: string): string {
  return [...value]
    .map((c) => (c === c.toUpperCase() ? c.toLowerCase() : c.toUpperCase()))
    .join('');
}

export function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
