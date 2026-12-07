import type { Page } from '@playwright/test';

/** Collects every 5xx response the page receives from now on. */
export function trackServerErrors(page: Page) {
  const errors: string[] = [];
  page.on('response', (response) => {
    if (response.status() >= 500) errors.push(`${response.status()} ${response.url()}`);
  });
  return errors;
}

/** Collects uncaught JavaScript errors on the page from now on. */
export function trackPageErrors(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  return errors;
}
