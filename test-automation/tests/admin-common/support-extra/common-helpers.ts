import type { Locator, Page } from '@playwright/test';
import { overlaps, type Box } from '../../agents/support/ui-checks';

/** Helpers for the checks common to ERP Data, Audit log and Settings (tests/admin-common/<category>/). */

declare global {
  interface Window {
    __pwSawLogin?: boolean;
  }
}

/** From the next page load on, records whether the login page ever appears (a "flash" during refresh). */
export async function watchLoginFlash(page: Page): Promise<void> {
  await page.addInitScript(() => {
    window.__pwSawLogin = false;
    const check = () => {
      if (document.querySelector('[data-testid="page-login"]')) window.__pwSawLogin = true;
    };
    new MutationObserver(check).observe(document, { childList: true, subtree: true });
  });
}

export const sawLogin = (page: Page) => page.evaluate(() => !!window.__pwSawLogin);

/** Pairs of visible children of `container` that overlap each other (e.g. toolbar buttons). */
export async function overlappingChildren(container: Locator): Promise<string[]> {
  const boxes: (Box & { label: string })[] = await container.evaluate((el) =>
    [...el.children]
      .filter((c) => {
        const s = getComputedStyle(c);
        const r = c.getBoundingClientRect();
        return s.display !== 'none' && s.visibility !== 'hidden' && r.width > 0 && r.height > 0;
      })
      .map((c) => {
        const r = c.getBoundingClientRect();
        return {
          x: r.x,
          y: r.y,
          width: r.width,
          height: r.height,
          label: (c.getAttribute('data-testid') ?? c.textContent ?? c.tagName).trim().slice(0, 30),
        };
      }),
  );
  const out: string[] = [];
  for (let i = 0; i < boxes.length; i++)
    for (let j = i + 1; j < boxes.length; j++) if (overlaps(boxes[i], boxes[j], 2)) out.push(`${boxes[i].label} / ${boxes[j].label}`);
  return out;
}

/** Elements inside `container` that stick out of the window to the right. */
export async function overflowingRight(page: Page, selector: string): Promise<string[]> {
  return page.evaluate((sel) => {
    const width = document.documentElement.clientWidth;
    return [...document.querySelectorAll(sel)]
      .filter((e) => {
        const r = e.getBoundingClientRect();
        return r.width > 0 && r.right > width + 1;
      })
      .map((e) => (e.getAttribute('data-testid') ?? e.textContent ?? e.tagName).trim().slice(0, 30));
  }, selector);
}

/** Number of cards per row (cards sharing the top position of the first card). */
export async function cardsPerRow(cards: Locator): Promise<number> {
  const tops = await cards.evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top)));
  return tops.filter((t) => Math.abs(t - tops[0]) <= 2).length;
}
