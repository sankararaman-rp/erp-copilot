import { LOCKOUT_THRESHOLD, TIMEOUTS } from './config';

/**
 * The site locks sign-in for 30s after 3 wrong passwords. Tests that need a wrong
 * password go through this tracker, which waits out the lockout before the attempt
 * that would trigger it, so "invalid credentials" tests are not polluted by a
 * lockout message. Counted across all accounts (we don't know whether the lock is
 * per account or per client), which is the safe choice.
 */
let failures = 0;
let lastFailureAt = 0;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export const failedAttempts = {
  /** Call before a login that is expected to fail. */
  async waitIfNeeded(): Promise<void> {
    if (Date.now() - lastFailureAt > TIMEOUTS.lockoutCooldown) failures = 0;
    if (failures >= LOCKOUT_THRESHOLD - 1) await this.cooldown();
  },

  /** Call after a login request that failed. */
  record(): void {
    failures += 1;
    lastFailureAt = Date.now();
  },

  /** Wait until any lockout from earlier failures has expired. */
  async cooldown(): Promise<void> {
    const remaining = lastFailureAt + TIMEOUTS.lockoutCooldown - Date.now();
    if (failures > 0 && remaining > 0) await sleep(remaining);
    failures = 0;
  },

  /** Forget earlier failures (after a lockout has been waited out). */
  reset(): void {
    failures = 0;
  },

  /** Wait the full lockout time (used when a lockout message was seen unexpectedly). */
  async fullCooldown(): Promise<void> {
    await sleep(TIMEOUTS.lockoutCooldown);
    failures = 0;
  },
};
