import type { Page } from '@playwright/test';
import { test, expect, observe } from './support/fixtures';
import { PATHS, TEXT } from './support/config';
import type { LoginPage, LoginResult } from './support/login.page';
import { trackServerErrors } from './support/network';
import { ADMIN, USER } from './support/test-data';

/** Login failed cleanly: no access, no server error, no technical text, form still usable. */
async function expectGracefulFailure(loginPage: LoginPage, result: LoginResult, serverErrors: string[]) {
  expect(result.outcome, 'no access is granted').not.toBe('dashboard');
  expect(result.message, 'no technical text in the message').not.toMatch(TEXT.technicalError);
  expect(serverErrors, 'no crash / 5xx response').toEqual([]);
  await loginPage.expectOnLoginPage();
}

/** Changes stored role values from user to admin, including inside JWT payloads. */
function tamperValue(value: string): string {
  let out = value
    .replace(
      /("(?:role|userRole|user_role|userType|user_type|type)"\s*:\s*")(user|normal|member|employee|consultant)"/gi,
      '$1admin"',
    )
    .replace(/("is_?admin"\s*:\s*)false/gi, '$1true');
  if (/^"?(user|normal|member)"?$/i.test(out)) out = out.replace(/user|normal|member/i, 'admin');

  return out.replace(/eyJ[\w-]+\.eyJ[\w-]+\.[\w-]*/g, (jwt) => {
    const [header, payload, signature] = jwt.split('.');
    const json = Buffer.from(payload, 'base64url').toString('utf8');
    const tampered = tamperValue(json);
    return tampered === json ? jwt : [header, Buffer.from(tampered).toString('base64url'), signature].join('.');
  });
}

/** Applies tamperValue to localStorage, sessionStorage and cookies. Returns what was changed. */
async function tamperStoredRole(page: Page): Promise<string[]> {
  const changed: string[] = [];
  const stores = await page.evaluate(() => ({ local: { ...localStorage }, session: { ...sessionStorage } }));
  const updates: { local: Record<string, string>; session: Record<string, string> } = { local: {}, session: {} };
  for (const area of ['local', 'session'] as const) {
    for (const [key, value] of Object.entries(stores[area])) {
      const tampered = tamperValue(value);
      if (tampered !== value) {
        updates[area][key] = tampered;
        changed.push(`${area}Storage.${key}`);
      }
    }
  }
  await page.evaluate((u) => {
    for (const [k, v] of Object.entries(u.local)) localStorage.setItem(k, v);
    for (const [k, v] of Object.entries(u.session)) sessionStorage.setItem(k, v);
  }, updates);

  const cookies = await page.context().cookies();
  const tamperedCookies = cookies
    .map((cookie) => ({ ...cookie, value: tamperValue(cookie.value) }))
    .filter((cookie, i) => cookie.value !== cookies[i].value);
  if (tamperedCookies.length) await page.context().addCookies(tamperedCookies);
  changed.push(...tamperedCookies.map((c) => `cookie.${c.name}`));
  return changed;
}

test.describe('Security', () => {
  test.beforeEach(async ({ loginPage }) => {
    await loginPage.goto();
  });

  for (const injection of [`' OR '1'='1`, `' OR 1=1 --`]) {
    test(`TC_SEC_01 - SQL injection in email field: ${injection}`, async ({ page, loginPage }) => {
      const serverErrors = trackServerErrors(page);

      const result = await loginPage.loginExpectingFailure(injection, 'anything');

      await expectGracefulFailure(loginPage, result, serverErrors);
    });
  }

  for (const injection of ['{"$ne": null}', '{"$gt": ""}']) {
    test(`TC_SEC_02 - NoSQL injection in password field: ${injection}`, async ({ page, loginPage }) => {
      const serverErrors = trackServerErrors(page);

      const result = await loginPage.loginExpectingFailure(ADMIN.email, injection);

      await expectGracefulFailure(loginPage, result, serverErrors);
      expect(result.outcome, 'treated as a normal (wrong) password').toBe('error');
    });
  }

  test('TC_SEC_03 - Script (XSS) in email field', async ({ page, loginPage }) => {
    const dialogs: string[] = [];
    page.on('dialog', async (dialog) => {
      dialogs.push(dialog.message());
      await dialog.dismiss();
    });
    const serverErrors = trackServerErrors(page);

    const result = await loginPage.loginExpectingFailure('<script>alert(1)</script>', 'anything');
    await page.waitForTimeout(1_000);

    expect(dialogs, 'no popup runs').toEqual([]);
    await expectGracefulFailure(loginPage, result, serverErrors);
  });

  test('TC_SEC_04 - HTML in email field', async ({ page, loginPage }) => {
    const serverErrors = trackServerErrors(page);

    const result = await loginPage.loginExpectingFailure('<b>admin</b>@test.com', 'anything');

    await expect(page.locator('b', { hasText: /^admin$/ }), 'HTML is not rendered').toHaveCount(0);
    await expectGracefulFailure(loginPage, result, serverErrors);
  });

  test('TC_SEC_05 - Password not shown in URL', async ({ page, loginPage }) => {
    const forbidden = [ADMIN.email, ADMIN.password, encodeURIComponent(ADMIN.email), encodeURIComponent(ADMIN.password)];
    const expectCleanUrl = () => {
      for (const value of forbidden) expect(page.url(), 'credentials never appear in the URL').not.toContain(value);
    };

    await loginPage.loginExpectingFailure(ADMIN.email, `${ADMIN.password}-wrong`);
    expectCleanUrl();

    await loginPage.loginAs(ADMIN);
    expectCleanUrl();
  });

  test('TC_SEC_06 - Password not stored in browser storage', async ({ page, loginPage }) => {
    await loginPage.loginAs(ADMIN);

    const state = await page.context().storageState({ indexedDB: true });
    const sessionStorageDump = await page.evaluate(() => JSON.stringify({ ...sessionStorage }));
    const everything = JSON.stringify(state) + sessionStorageDump;

    for (const form of [
      ADMIN.password,
      encodeURIComponent(ADMIN.password),
      Buffer.from(ADMIN.password).toString('base64'),
    ]) {
      expect(everything.includes(form), 'plain-text password is not stored anywhere').toBe(false);
    }
  });

  test('TC_SEC_07 - Tamper stored role from user to admin', async ({ page, loginPage, dashboard }) => {
    await loginPage.loginAs(USER);
    await dashboard.expectUserDashboard();

    const changed = await tamperStoredRole(page);
    observe(changed.length ? `Tampered: ${changed.join(', ')}` : 'No stored role value found in browser storage');

    await page.reload();
    await page.goto(PATHS.adminDashboard);
    await page.waitForLoadState('domcontentloaded');
    await page.waitForTimeout(3_000);

    await dashboard.expectNoAdminFeatures(); // admin access still denied
  });

  test('TC_SEC_08 - Special characters / unicode / emoji in fields', async ({ page, loginPage }) => {
    const serverErrors = trackServerErrors(page);

    const result = await loginPage.loginExpectingFailure('ädmin@tést.com', '😀#$%^');

    await expectGracefulFailure(loginPage, result, serverErrors);
  });

  test('TC_SEC_09 - Very long input (5000 characters)', async ({ page, loginPage }) => {
    const serverErrors = trackServerErrors(page);
    const long = 'a'.repeat(5000);

    const result = await loginPage.loginExpectingFailure(long, long);

    await expectGracefulFailure(loginPage, result, serverErrors);
    const responsive = await Promise.race([
      page.evaluate(() => true),
      new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 5_000)),
    ]);
    expect(responsive, 'page does not hang').toBe(true);
  });

  test('TC_SEC_10 - Page served over HTTPS', async ({ page, baseURL }) => {
    expect(baseURL, 'app URL uses https').toMatch(/^https:\/\//);

    // Navigation fails on an invalid certificate (ignoreHTTPSErrors is off), so success = valid cert.
    const response = await page.goto(PATHS.login);
    expect(response?.ok()).toBe(true);
    const security = await response?.securityDetails();
    if (security) {
      test.info().attach('certificate', { body: JSON.stringify(security, null, 2), contentType: 'application/json' });
      expect(security.validTo ?? Infinity, 'certificate not expired').toBeGreaterThan(Date.now() / 1000);
    } else {
      observe('Browser did not expose certificate details; validity confirmed by successful https navigation');
    }

    const httpUrl = new URL(PATHS.login, baseURL).toString().replace(/^https:/, 'http:');
    await page.goto(httpUrl);
    expect(page.url(), 'http:// redirects to https://').toMatch(/^https:\/\//);
  });
});
