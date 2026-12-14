import { expect, type Page } from '@playwright/test';
import { PANEL_TIMEOUTS } from './panels-config';

/**
 * Export CSV (Audit log) and Export current data as SQL (Settings) build the file in the browser and
 * hand it to the app's saveFile(): a real download (claude.ai's download capability, or a temporary
 * download link in any other browser); only when neither works does the app copy it to the clipboard.
 *
 * captureExports() (call it before the page loads) records every download and every clipboard write,
 * in every browser, without clipboard permissions. exportFrom() clicks the button and returns the file
 * from whichever way it came.
 */

export interface ExportedFile {
  /** "download" when the browser downloaded a file, "clipboard" when the app copied it instead. */
  via: 'download' | 'clipboard';
  /** File name (downloads only). */
  filename?: string;
  text: string;
}

declare global {
  interface Window {
    __pwCopied?: string[];
  }
}

/** Downloads each page has made, in order (filled by the listener captureExports adds). */
const pageDownloads = new WeakMap<Page, Promise<ExportedFile>[]>();

/**
 * Records every export of `page` from now on: clipboard writes (installed before any page script runs)
 * and browser downloads (the app saves files through a temporary download link).
 */
export async function captureExports(page: Page): Promise<void> {
  if (!pageDownloads.has(page)) {
    const list: Promise<ExportedFile>[] = [];
    pageDownloads.set(page, list);
    page.on('download', (d) => {
      const file = d.path().then(async (path) => {
        const fs = await import('fs');
        return { via: 'download' as const, filename: d.suggestedFilename(), text: fs.readFileSync(path, 'utf8') };
      });
      file.catch(() => undefined); // read when asked for; never an unhandled rejection
      list.push(file);
    });
  }
  await page.addInitScript(() => {
    window.__pwCopied = [];
    const record = (text: string) => {
      window.__pwCopied!.push(String(text));
      return Promise.resolve();
    };
    try {
      if (navigator.clipboard) {
        Object.defineProperty(navigator.clipboard, 'writeText', { value: record, configurable: true });
      } else {
        Object.defineProperty(navigator, 'clipboard', { value: { writeText: record }, configurable: true });
      }
    } catch {
      // leave the clipboard alone; downloads still work
    }
  });
}

const copiedCount = (page: Page) => page.evaluate(() => window.__pwCopied?.length ?? 0);
const downloadCount = (page: Page) => pageDownloads.get(page)?.length ?? 0;

/** Clicks `trigger` and returns the exported file, from a download or the clipboard (whichever comes). */
export async function exportFrom(page: Page, trigger: () => Promise<void>, timeout = PANEL_TIMEOUTS.server): Promise<ExportedFile> {
  const copiedBefore = await copiedCount(page);
  const downloadsBefore = downloadCount(page);
  await trigger();
  let result: ExportedFile | undefined;
  await expect
    .poll(
      async () => {
        const downloads = pageDownloads.get(page) ?? [];
        if (downloads.length > downloadsBefore) {
          result = await downloads[downloads.length - 1];
          return true;
        }
        const copied = await page.evaluate((n) => (window.__pwCopied ?? []).slice(n), copiedBefore);
        if (copied.length) result = { via: 'clipboard', text: copied[copied.length - 1] };
        return !!result;
      },
      { message: 'export produced a file (download or clipboard)', timeout, intervals: [250, 500, 1000] },
    )
    .toBe(true);
  return result!;
}

/** Number of exports (downloads + clipboard copies) the page has made so far. */
export async function exportsMade(page: Page): Promise<number> {
  return (await copiedCount(page)) + downloadCount(page);
}

/** Parses CSV text (RFC 4180: quoted fields, doubled quotes, line breaks inside quotes). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += ch;
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

/** INSERT row count per table in an SQL export (multi-row "INSERT INTO t (...) VALUES (...),(...);"). */
export function sqlInsertCounts(sql: string): Record<string, number> {
  const counts: Record<string, number> = {};
  const re = /INSERT INTO\s+["'`]?(\w+)["'`]?\s*\([^)]*\)\s*VALUES\s*/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(sql))) {
    const table = m[1];
    let i = re.lastIndex;
    let depth = 0;
    let quote = false;
    let rowsHere = 0;
    for (; i < sql.length; i++) {
      const ch = sql[i];
      if (quote) {
        if (ch === "'" && sql[i + 1] === "'") i++;
        else if (ch === "'") quote = false;
        continue;
      }
      if (ch === "'") quote = true;
      else if (ch === '(') {
        if (depth === 0) rowsHere++;
        depth++;
      } else if (ch === ')') depth--;
      else if (ch === ';' && depth === 0) break;
    }
    counts[table] = (counts[table] ?? 0) + rowsHere;
    re.lastIndex = i;
  }
  return counts;
}

/** Table names with a CREATE TABLE statement in an SQL export. */
export function sqlCreatedTables(sql: string): string[] {
  return [...sql.matchAll(/CREATE TABLE(?: IF NOT EXISTS)?\s+["'`]?(\w+)/gi)].map((m) => m[1]);
}

/**
 * Imports an SQL export into an EMPTY database with the SQL engine the app itself loads
 * (sql.js / SQLite, /vendor/sql-asm.js), statement by statement. MySQL-only session statements
 * (SET ...) are skipped and listed. Returns the errors and the row count of every table afterwards.
 */
export async function importSqlInBrowser(
  page: Page,
  sql: string,
): Promise<{ errors: string[]; skipped: string[]; counts: Record<string, number>; query: (q: string) => Promise<unknown[][]> }> {
  const statements = sqlStatements(sql);
  const result = await page.evaluate(async (stmts) => {
    const w = window as unknown as { initSqlJs?: () => Promise<any> };
    if (typeof w.initSqlJs !== 'function') {
      await new Promise<void>((resolve, reject) => {
        const s = document.createElement('script');
        s.src = '/vendor/sql-asm.js';
        s.onload = () => resolve();
        s.onerror = () => reject(new Error('sql engine not available'));
        document.head.appendChild(s);
      });
    }
    const SQL = await w.initSqlJs!();
    const db = new SQL.Database();
    const errors: string[] = [];
    const skipped: string[] = [];
    for (const stmt of stmts) {
      if (/^SET\s/i.test(stmt)) {
        skipped.push(stmt);
        continue;
      }
      try {
        db.run(stmt);
      } catch (e) {
        errors.push(`${(e as Error).message} :: ${stmt.slice(0, 120)}`);
      }
    }
    const counts: Record<string, number> = {};
    const tables = db.exec("SELECT name FROM sqlite_master WHERE type = 'table'");
    for (const [name] of tables[0]?.values ?? []) counts[name as string] = db.exec(`SELECT COUNT(*) FROM ${name}`)[0].values[0][0] as number;
    (window as unknown as { __pwImported?: unknown }).__pwImported = db;
    return { errors, skipped, counts };
  }, statements);
  const query = (q: string) =>
    page.evaluate((text) => {
      const db = (window as unknown as { __pwImported: { exec: (s: string) => { values: unknown[][] }[] } }).__pwImported;
      return db.exec(text)[0]?.values ?? [];
    }, q);
  return { ...result, query };
}

/** Every SQL statement in an export, split on semicolons outside quotes (comments dropped). */
export function sqlStatements(sql: string): string[] {
  const statements: string[] = [];
  let current = '';
  let quote = false;
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    if (!quote && ch === '-' && sql[i + 1] === '-') {
      while (i < sql.length && sql[i] !== '\n') i++;
      continue;
    }
    if (ch === "'") {
      if (quote && sql[i + 1] === "'") {
        current += "''";
        i++;
        continue;
      }
      quote = !quote;
    }
    if (ch === ';' && !quote) {
      if (current.trim()) statements.push(current.trim());
      current = '';
    } else current += ch;
  }
  if (current.trim()) statements.push(current.trim());
  return statements;
}
