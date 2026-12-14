import { expect, type Locator, type Page } from '@playwright/test';
import type { Row } from '../../admin-common/support/panels-api';
import { PANEL_TIMEOUTS } from '../../admin-common/support/panels-config';
import type { ErpDataPage } from '../../admin-common/support/panels.page';

/** UI header of a column: "company_id" -> "company id". */
export const headerOf = (column: string) => column.replace(/_/g, ' ');

/** Text of a value the way the table shows it (js/app.js fmtCell). */
export function cellText(v: unknown): string {
  if (v == null) return '—';
  if (typeof v === 'number' && (Math.abs(v) >= 10000 || !Number.isInteger(v))) return v.toLocaleString('en-US', { maximumFractionDigits: 2 });
  return String(v);
}

/**
 * What the app's search does (SQL in the browser): any column, CAST(col AS TEXT) LIKE '%term%',
 * term trimmed, case-insensitive for ASCII. Used to compute the expected result set.
 */
export function rowMatches(row: Row, term: string): boolean {
  const q = term.trim().toLowerCase();
  if (!q) return true;
  return Object.values(row).some((v) => v != null && String(v).toLowerCase().includes(q));
}

/** Waits until the "N records" label shows `n`. */
export async function expectCount(erp: ErpDataPage, n: number, what = 'record count'): Promise<void> {
  await expect(erp.rowCount, what).toHaveText(`${n} ${n === 1 ? 'record' : 'records'}`, { timeout: PANEL_TIMEOUTS.ui });
}

/** Primary-key values (first column) of the rows on this page. */
export async function idsOnPage(erp: ErpDataPage): Promise<string[]> {
  return erp.rows.locator('td:first-child').allInnerTexts().then((t) => t.map((s) => s.trim()));
}

/** Collects every request the page makes from now on. */
export function recordAllRequests(page: Page): string[] {
  const list: string[] = [];
  page.on('request', (r) => list.push(`${r.method()} ${r.url()}`));
  return list;
}

/** WCAG contrast ratio of an element's text against the first opaque background behind it. */
export async function contrastOf(el: Locator): Promise<number> {
  return el.evaluate((node) => {
    const parse = (c: string) => {
      const m = c.match(/rgba?\(([^)]+)\)/);
      if (!m) return [0, 0, 0, 0];
      const p = m[1].split(/[\s,/]+/).filter(Boolean).map(Number);
      return [p[0], p[1], p[2], p[3] ?? 1];
    };
    const lum = ([r, g, b]: number[]) => {
      const f = (v: number) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    };
    const fg = parse(getComputedStyle(node).color);
    let cur: Element | null = node;
    let bg = [255, 255, 255, 1];
    while (cur) {
      const c = parse(getComputedStyle(cur).backgroundColor);
      if (c[3] > 0.5) {
        bg = c;
        break;
      }
      cur = cur.parentElement;
    }
    const [a, b] = [lum(fg), lum(bg)].sort((x, y) => y - x);
    return (a + 0.05) / (b + 0.05);
  });
}
