import type { Locator, Page } from '@playwright/test';
import { test, expect, observe } from '../support/fixtures';
import { ADMIN } from '../../login/support/test-data';
import { expectedEmails } from '../support/users-api';
import { USERS_IDS } from '../support/users-config';

/** Current theme: the data-theme attribute, or the system setting when none is set. */
const currentTheme = (page: Page) =>
  page.evaluate(
    () => document.documentElement.getAttribute('data-theme') ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'),
  );

/** WCAG contrast ratio between an element's text and the first solid background behind it (null if not rgb). */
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

/** Hue (0-360) of an element's text colour. */
const textHue = (locator: Locator) =>
  locator.evaluate((el) => {
    const [r, g, b] = (getComputedStyle(el).color.match(/[\d.]+/g) ?? ['0', '0', '0']).map(Number).map((v) => v / 255);
    const max = Math.max(r, g, b);
    const d = max - Math.min(r, g, b);
    if (!d) return { hue: -1, css: getComputedStyle(el).color };
    const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return { hue: (h * 60 + 360) % 360, css: getComputedStyle(el).color };
  });

/** True when two elements' boxes overlap. */
async function overlaps(a: Locator, b: Locator): Promise<boolean> {
  const [x, y] = [await a.boundingBox(), await b.boundingBox()];
  if (!x || !y) return false;
  return x.x < y.x + y.width - 1 && y.x < x.x + x.width - 1 && x.y < y.y + y.height - 1 && y.y < x.y + x.height - 1;
}

test.describe('Users - UI / Accessibility', () => {
  test('TC-USR-160 - Light/dark theme toggle', async ({ page, usersPage }) => {
    await usersPage.openAsAdmin();
    const before = await currentTheme(page);

    await page.getByTestId(USERS_IDS.theme).click();
    await expect.poll(() => currentTheme(page), { message: 'theme switches' }).not.toBe(before);
    const after = await currentTheme(page);

    const check = async (name: string, locator: Locator) => {
      const ratio = await contrastRatio(locator);
      if (ratio === null) observe(`${name}: colour format not rgb(); contrast not measured.`);
      else expect.soft(ratio, `${name} readable in ${after} theme (${ratio.toFixed(2)}:1)`).toBeGreaterThanOrEqual(3);
    };
    await check('User name', usersPage.rows.first().getByTestId(USERS_IDS.rowName));
    await check('Role badge', usersPage.rows.first().getByTestId(USERS_IDS.rowRole));
    await check('Status badge', usersPage.rows.first().getByTestId(USERS_IDS.rowStatus));
    await check('Edit button', usersPage.rows.first().getByTestId(USERS_IDS.edit));
    await check('Add user button', usersPage.addButton);
    await usersPage.openAdd();
    await check('Modal title', usersPage.modalTitle);
    await check('Modal Cancel', usersPage.cancelButton);
    await usersPage.cancelButton.click();

    // Switch back: both themes readable
    await page.getByTestId(USERS_IDS.theme).click();
    await expect.poll(() => currentTheme(page)).toBe(before);
    await check('User name', usersPage.rows.first().getByTestId(USERS_IDS.rowName));
  });

  test('TC-USR-161 - Responsive layout', async ({ page, usersPage }) => {
    await usersPage.openAsAdmin();

    for (const width of [1366, 1024, 768, 375]) {
      await page.setViewportSize({ width, height: width === 375 ? 812 : 800 });
      await expect(usersPage.table, `${width}px: table shown`).toBeVisible();
      // Actions reachable (table scrolls or stacks)
      const del = usersPage.rows.first().getByTestId(USERS_IDS.edit);
      await del.scrollIntoViewIfNeeded();
      await expect(del, `${width}px: row actions reachable`).toBeInViewport();
      await expect(usersPage.addButton, `${width}px: Add user reachable`).toBeVisible();
      // Modal fits the screen
      await usersPage.openAdd();
      const box = (await usersPage.modal.boundingBox())!;
      expect(box.x, `${width}px: modal not cut off on the left`).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width, `${width}px: modal fits the width`).toBeLessThanOrEqual(width + 1);
      await usersPage.saveButton.scrollIntoViewIfNeeded();
      await expect(usersPage.saveButton, `${width}px: modal buttons reachable`).toBeInViewport();
      await usersPage.cancelButton.click();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      if (overflow > 1) observe(`${width}px: the whole page scrolls sideways by ${overflow}px.`);
    }
  });

  test('TC-USR-162 - Keyboard navigation & focus', async ({ page, usersPage }) => {
    await usersPage.openAsAdmin();
    const focusedId = () => page.evaluate(() => document.activeElement?.getAttribute('data-testid') ?? document.activeElement?.tagName ?? '');
    const focusVisible = () =>
      page.evaluate(() => {
        const el = document.activeElement as HTMLElement | null;
        if (!el) return false;
        const s = getComputedStyle(el);
        return (s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0) || s.boxShadow !== 'none';
      });

    // 1. Tab through search, filters, Add user, row actions
    await usersPage.search.focus();
    const order = [await focusedId()];
    for (let i = 0; i < 6; i++) {
      await page.keyboard.press('Tab');
      order.push(await focusedId());
      expect.soft(await focusVisible(), `visible focus on ${order.at(-1)}`).toBe(true);
    }
    const expected = [USERS_IDS.search, USERS_IDS.roleFilter, USERS_IDS.statusFilter, USERS_IDS.addUser, USERS_IDS.edit];
    expect(order.slice(0, 5), 'logical tab order').toEqual(expected);

    // 2. Open the modal and Tab: focus stays inside, and returns to Add user on close
    await usersPage.addButton.focus();
    await page.keyboard.press('Enter');
    await expect(usersPage.modal).toBeVisible();
    for (let i = 0; i < 15; i++) {
      await page.keyboard.press('Tab');
      const inside = await usersPage.modal.evaluate((m) => m.contains(document.activeElement));
      expect(inside, `focus trapped in the modal (Tab ${i + 1})`).toBe(true);
    }
    await page.keyboard.press('Escape');
    await expect(usersPage.modal).toBeHidden();
    await expect(usersPage.addButton, 'focus returns to Add user').toBeFocused();
  });

  test('TC-USR-163 - Screen-reader labels', async ({ page, usersPage }) => {
    await usersPage.openAsAdmin();

    await expect(page.getByRole('searchbox', { name: /search/i }), 'search box has a name').toBeVisible();
    await expect(page.getByRole('combobox', { name: /role/i }).first(), 'Role filter has a name').toBeVisible();
    await expect(page.getByRole('combobox', { name: /status/i }).first(), 'Status filter has a name').toBeVisible();
    await expect(page.getByRole('button', { name: /add user/i }), 'Add user has a name').toBeVisible();

    const row = (await usersPage.readRows()).find((r) => r.email.toLowerCase() !== ADMIN.email.toLowerCase())!;
    for (const action of ['Edit', row.actions.includes('Suspend') ? 'Suspend' : 'Activate', 'Delete']) {
      await expect(
        page.getByRole('button', { name: `${action} ${row.name}` }),
        `action button names the user (e.g. '${action} ${row.name}')`,
      ).toHaveCount(1);
    }

    await usersPage.openAdd();
    for (const label of ['Full name', 'Email', 'Role', 'Password']) {
      await expect(usersPage.modal.getByLabel(label, { exact: true }), `modal field '${label}' has a label`).toHaveCount(1);
    }
    await expect(page.getByRole('dialog', { name: 'Add user' }), 'dialog is named').toBeVisible();
    await expect(usersPage.closeButton, 'close icon is named').toHaveAccessibleName(/close/i);
  });

  test('TC-USR-164 - Disabled and destructive action styling', async ({ page, usersPage }) => {
    await usersPage.openAsAdmin();
    const other = (await usersPage.readRows()).find((r) => r.email.toLowerCase() !== ADMIN.email.toLowerCase())!;

    // Delete in red
    const del = usersPage.rowAction(other.email, 'delete');
    const { hue, css } = await textHue(del);
    expect(hue >= 340 || (hue >= 0 && hue <= 20), `Delete is red (${css})`).toBe(true);

    // Disabled actions dimmed with a not-allowed cursor
    const disabled = usersPage.rowAction(ADMIN.email, 'delete');
    const look = await disabled.evaluate((el) => ({ opacity: Number(getComputedStyle(el).opacity), cursor: getComputedStyle(el).cursor }));
    expect(look.opacity, 'disabled action dimmed').toBeLessThan(1);
    expect(look.cursor, 'not-allowed cursor').toBe('not-allowed');

    // Hover state on an enabled action
    const edit = usersPage.rowAction(other.email, 'edit');
    const style = () => edit.evaluate((el) => `${getComputedStyle(el).backgroundColor}|${getComputedStyle(el).color}|${getComputedStyle(el).textDecorationLine}`);
    await page.mouse.move(0, 0);
    const idle = await style();
    await edit.hover();
    await expect.poll(style, { message: 'enabled action changes on hover' }).not.toBe(idle);
  });

  test('TC-USR-165 - Browser compatibility', async ({ usersPage }, testInfo) => {
    // Runs in the browser chosen with --project (chromium, chrome, edge, firefox, safari).
    observe(`Key flows checked in ${testInfo.project.name}.`);
    await usersPage.openAsAdmin();

    await usersPage.searchFor('a');
    await usersPage.expectEmails(await expectedEmails({ search: 'a' }), 'search works');
    await usersPage.clearSearch();
    await usersPage.filterRole('Admin');
    await usersPage.expectEmails(await expectedEmails({ role: 'admin' }), 'role filter works');
    await usersPage.filterStatus('Active');
    await usersPage.expectEmails(await expectedEmails({ role: 'admin', status: 'active' }), 'status filter works');
    await usersPage.filterRole('All roles');
    await usersPage.filterStatus('All statuses');
    await usersPage.openAdd();
    await expect(usersPage.modalTitle).toHaveText('Add user');
    await usersPage.cancelButton.click();
    await expect(usersPage.modal).toBeHidden();
    const headers = await usersPage.table.locator('thead th').count();
    expect(headers, 'table layout intact').toBe(7);
  });

  test.describe('at 200% zoom', () => {
    // 200% zoom on a 1366x768 screen = a 683x384 CSS-pixel viewport at device scale 2.
    test.use({ viewport: { width: 683, height: 384 }, deviceScaleFactor: 2 });

    test('TC-USR-166 - 200% zoom', async ({ usersPage }) => {
      await usersPage.openAsAdmin();

      const toolbar = [usersPage.search, usersPage.roleFilter, usersPage.statusFilter, usersPage.count, usersPage.addButton];
      for (let i = 0; i < toolbar.length; i++) {
        for (let j = i + 1; j < toolbar.length; j++) {
          expect(await overlaps(toolbar[i], toolbar[j]), `toolbar items ${i} and ${j} do not overlap`).toBe(false);
        }
      }
      const first = usersPage.rows.first();
      expect(
        await overlaps(first.getByTestId(USERS_IDS.rowName), first.getByTestId(USERS_IDS.rowEmail)),
        'name and email do not overlap',
      ).toBe(false);

      // Content usable
      await usersPage.addButton.scrollIntoViewIfNeeded();
      await usersPage.openAdd();
      await usersPage.saveButton.scrollIntoViewIfNeeded();
      await expect(usersPage.saveButton, 'modal usable').toBeInViewport();
      await usersPage.cancelButton.click();
      await usersPage.searchFor('admin');
      await usersPage.expectEmails(await expectedEmails({ search: 'admin' }));
    });
  });
});
