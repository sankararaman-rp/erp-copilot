import path from 'path';
import type { Page, TestInfo } from '@playwright/test';

/**
 * Saves a full-page screenshot of the test result as
 *   <resultsFolder>/screenshots/<browser>/<prefix>-<number>[-<variant>].png
 * e.g. test-results/login/admin/screenshots/chromium/test-case-login-admin-user-1.png
 * for TC_ADM_01, and attaches it to the HTML report.
 *
 * <number> comes from the test title (TC_ADM_07 -> 7, TC-012 -> 12, TC-USR-045 -> 45). Data-driven cases that run
 * the same TC several times pass a variant (1, 2, ...) to keep the files apart.
 */
export async function saveTestCaseScreenshot(
  page: Page,
  testInfo: TestInfo,
  options: { resultsFolder: string; prefix: string; variant?: number },
): Promise<void> {
  if (page.isClosed()) return;
  const match =
    testInfo.title.match(/TC_[A-Z]+_(\d+)/) ??
    testInfo.title.match(/^TC-(\d+)\b/) ??
    testInfo.title.match(/^TC-[A-Z]+-(\d+)\b/);
  const number = match ? String(Number(match[1])) : testInfo.title.replace(/\W+/g, '-');
  const name = `${options.prefix}-${number}${options.variant ? `-${options.variant}` : ''}`;
  const projectRoot = path.dirname(testInfo.config.configFile ?? process.cwd());
  const file = path.join(projectRoot, options.resultsFolder, 'screenshots', testInfo.project.name, `${name}.png`);

  await page.screenshot({ path: file, fullPage: true });
  await testInfo.attach(name, { path: file, contentType: 'image/png' });
}
