import type { Locator, Page, Request } from '@playwright/test';

/** Layout, colour and network checks shared by the Agents specs. */

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** True when two boxes overlap by more than `tolerance` px in both directions. */
export function overlaps(a: Box, b: Box, tolerance = 1): boolean {
  const x = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const y = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return x > tolerance && y > tolerance;
}

/** Boxes of the cells of a table row, left to right. */
export async function cellBoxes(row: Locator): Promise<Box[]> {
  return row.evaluate((tr) =>
    [...tr.children].map((td) => {
      const r = td.getBoundingClientRect();
      return { x: r.x, y: r.y, width: r.width, height: r.height };
    }),
  );
}

/**
 * Text colour of an element against the first non-transparent background behind it,
 * as a WCAG contrast ratio (1 = invisible, 21 = black on white).
 */
export async function contrastRatio(element: Locator): Promise<number> {
  return element.evaluate((el) => {
    const parse = (c: string) => {
      const m = c.match(/rgba?\(([^)]+)\)/);
      if (!m) return [0, 0, 0, 0];
      const parts = m[1].split(/[\s,/]+/).filter(Boolean).map(Number);
      return [parts[0], parts[1], parts[2], parts[3] ?? 1];
    };
    const lum = ([r, g, b]: number[]) => {
      const f = (v: number) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    };
    const fg = parse(getComputedStyle(el).color);
    let node: Element | null = el;
    let bg = [255, 255, 255, 1];
    while (node) {
      const c = parse(getComputedStyle(node).backgroundColor);
      if (c[3] > 0.5) {
        bg = c;
        break;
      }
      node = node.parentElement;
    }
    const [l1, l2] = [lum(fg), lum(bg)].sort((a, b) => b - a);
    return (l1 + 0.05) / (l2 + 0.05);
  });
}

/** [r, g, b] of a computed colour property of the element. */
export async function rgbOf(element: Locator, property: 'color' | 'backgroundColor' = 'color'): Promise<number[]> {
  return element.evaluate((el, prop) => {
    const value = getComputedStyle(el)[prop as 'color'];
    const m = value.match(/rgba?\(([^)]+)\)/);
    return m ? m[1].split(/[\s,/]+/).filter(Boolean).slice(0, 3).map(Number) : [0, 0, 0];
  }, property);
}

/** True for a clearly red colour (danger / destructive). */
export const isReddish = ([r, g, b]: number[]) => r > 120 && r > g + 40 && r > b + 30;

/** Horizontal overflow of the page (px the content is wider than the window). */
export async function pageOverflowX(page: Page): Promise<number> {
  return page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
}

/** Records requests matching `filter` from now on. */
export function recordRequests(page: Page, filter: (request: Request) => boolean): { list: string[] } {
  const record = { list: [] as string[] };
  page.on('request', (request) => {
    if (filter(request)) record.list.push(`${request.method()} ${request.url()} ${request.postData() ?? ''}`);
  });
  return record;
}

/** The app's "agent deleted" audit report (POST /api/auth/event, action agent_deleted). */
export const isAgentDeletedEvent = (request: Request) =>
  request.method() === 'POST' && request.url().includes('/api/auth/event') && (request.postData() ?? '').includes('agent_deleted');

/** A DELETE request, or any write to an agents API. */
export const isAgentDelete = (request: Request) =>
  request.method() === 'DELETE' || (request.method() !== 'GET' && /\/api\/[^?]*agents?\b/i.test(new URL(request.url()).pathname));

/** Collects console errors (type "error") on the page from now on. */
export function trackConsoleErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  return errors;
}

/** Collects failed requests (network failures and 4xx/5xx answers) from now on. */
export function trackFailedRequests(page: Page): string[] {
  const failed: string[] = [];
  page.on('requestfailed', (r) => failed.push(`FAILED ${r.method()} ${r.url()} ${r.failure()?.errorText ?? ''}`));
  page.on('response', (r) => {
    if (r.status() >= 400) failed.push(`${r.status()} ${r.request().method()} ${r.url()}`);
  });
  return failed;
}

const DAY = 864e5;

/**
 * Does the Created cell agree with the agent's createdAt? Accepts the app's relative style
 * ("Just now", "3 min ago", "5 h ago", "2 d ago") and dates ("27 Nov", "Nov 27", "27 Nov 2025").
 * Dates are compared in the test's time zone (the specs use Asia/Kolkata, as the sheet asks).
 */
export function createdMatches(text: string, createdAt: number, timeZone = 'Asia/Kolkata', now = Date.now()): boolean {
  const age = now - createdAt;
  const t = text.trim();
  if (/^just now$/i.test(t)) return age < 2 * 60_000;
  let m = t.match(/^(\d+) min ago$/);
  if (m) return Math.abs(Math.floor(age / 60_000) - Number(m[1])) <= 1;
  m = t.match(/^(\d+) h ago$/);
  if (m) return Math.abs(Math.floor(age / 3_600_000) - Number(m[1])) <= 1;
  m = t.match(/^(\d+) d ago$/);
  if (m) return Math.abs(Math.floor(age / DAY) - Number(m[1])) <= 1;
  const d = new Date(createdAt);
  const part = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en', { timeZone, ...o }).format(d);
  const day = part({ day: 'numeric' });
  const month = part({ month: 'short' });
  const year = part({ year: 'numeric' });
  return new RegExp(`\\b${day}\\b`).test(t) && t.includes(month) && (!/\d{4}/.test(t) || t.includes(year));
}

/** "relative" or "date" - to check every row uses the same format. */
export const createdFormat = (text: string) => (/ago$|^just now$/i.test(text.trim()) ? 'relative' : 'date');
