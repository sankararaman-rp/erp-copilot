import type { Locator, Page } from '@playwright/test';
import { test, expect, observe } from '../support/fixtures';

/** Current theme: the data-theme attribute, or the system setting when none is set. */
const currentTheme = (page: Page) =>
  page.evaluate(
    () =>
      document.documentElement.getAttribute('data-theme') ??
      (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'),
  );

/**
 * WCAG contrast ratio between an element's text colour and the first solid background
 * behind it. null when the browser reports colours in a format other than rgb().
 */
const contrastRatio = (locator: Locator) =>
  locator.evaluate((el) => {
    const rgb = (c: string) => (c.startsWith('rgb') ? (c.match(/[\d.]+/g) ?? []).map(Number) : null);
    const luminance = ([r, g, b]: number[]) => {
      const f = (v: number) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    };
    let background: number[] | null = null;
    for (let node: Element | null = el; node; node = node.parentElement) {
      const c = rgb(getComputedStyle(node).backgroundColor);
      if (c === null) return null;
      if (c.length < 4 || c[3] > 0) {
        background = c;
        break;
      }
    }
    const foreground = rgb(getComputedStyle(el).color);
    if (!foreground) return null;
    const [a, b] = [luminance(foreground), luminance(background ?? [255, 255, 255])];
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  });

test.describe('Dashboard UI - Theme & Keyboard', () => {
  test('TC-066 - Theme toggle', async ({ page, adminDashboard }) => {
    await adminDashboard.openAsAdmin();
    const before = await currentTheme(page);

    await adminDashboard.themeButton.click();
    await expect.poll(() => currentTheme(page), { message: 'theme switches' }).not.toBe(before);
    const after = await currentTheme(page);

    const samples: [string, Locator][] = [
      ['Users tile', adminDashboard.tile('users')],
      ['Receivables card', adminDashboard.signalCount('receivables')],
      ['Recent activity', adminDashboard.recentActivity.locator('.wrap').first()],
      ['Page title', adminDashboard.pageTitle],
    ];
    for (const [name, locator] of samples) {
      const ratio = await contrastRatio(locator);
      if (ratio === null) observe(`${name}: colour format not rgb(); contrast not measured.`);
      else expect.soft(ratio, `${name} stays readable in ${after} theme (contrast ${ratio.toFixed(2)}:1)`).toBeGreaterThanOrEqual(3);
    }

    await adminDashboard.reload();
    expect(await currentTheme(page), 'choice persists after reload').toBe(after);
  });

  test('TC-068 - Keyboard access', async ({ page, adminDashboard, chat }) => {
    await adminDashboard.openAsAdmin();

    // Tab through the page and note where focus goes.
    const order: string[] = [];
    let briefingFocusVisible = false;
    for (let i = 0; i < 80 && !order.includes('signal:receivables'); i++) {
      await page.keyboard.press('Tab');
      const focused = await page.evaluate(() => {
        const el = document.activeElement as HTMLElement | null;
        if (!el) return null;
        const style = getComputedStyle(el);
        return {
          id: el.dataset.signal ? `signal:${el.dataset.signal}` : (el.getAttribute('data-testid') ?? el.tagName),
          visible: (style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0) || style.boxShadow !== 'none',
        };
      });
      if (!focused) continue;
      order.push(focused.id);
      if (focused.id === 'adm-ai-briefing-action') briefingFocusVisible = focused.visible;
    }
    const briefingAt = order.indexOf('adm-ai-briefing-action');
    const signalAt = order.indexOf('signal:receivables');
    expect(briefingAt, `Generate briefing can be reached with Tab (order: ${order.join(' > ')})`).toBeGreaterThanOrEqual(0);
    expect(signalAt, 'Ask Copilot card comes after Generate briefing (logical order)').toBeGreaterThan(briefingAt);
    expect(briefingFocusVisible, 'focus is visible on Generate briefing').toBe(true);

    // Enter triggers both actions.
    const briefingPrompt = await adminDashboard.promptOf(adminDashboard.briefingButton);
    await adminDashboard.briefingButton.focus();
    await page.keyboard.press('Enter');
    await chat.expectOpenedWith(briefingPrompt);

    await adminDashboard.goto();
    const cardPrompt = await adminDashboard.promptOf(adminDashboard.signal('receivables'));
    await adminDashboard.signal('receivables').focus();
    await page.keyboard.press('Enter');
    await chat.expectOpenedWith(cardPrompt);
  });
});
