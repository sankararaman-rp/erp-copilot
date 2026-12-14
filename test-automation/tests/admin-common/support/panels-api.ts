import { expect, test, type APIResponse } from '@playwright/test';
import { TIMEOUTS } from '../../login/support/config';
import {
  adminSession,
  getAudit,
  rawRequest,
  signIn,
  type AuditEntry,
  type Row,
  type Snapshot,
} from '../../dashboard/support/admin-api';
import type { Credentials } from '../../login/support/test-data';
import { COLLECTIONS, POLICY_KEYS, type Policy, type PolicyKey, type TableName } from './panels-config';

/**
 * REST helpers for the ERP Data, Audit log and Settings tests, on top of
 * tests/dashboard/support/admin-api.ts (sign-in, raw requests, audit log, snapshot).
 *
 * Every ERP record the tests create has an id chosen by nextFreeId() (top of the id range, e.g. C999)
 * and is tracked by TempRecords, which deletes it after the test, pass or fail.
 */

export { getAudit, type AuditEntry, type Row };

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Any request as the admin; "Too many requests" (429) is waited out and retried. */
export async function adminRequest(method: string, path: string, data?: unknown): Promise<APIResponse> {
  for (let attempt = 1; ; attempt++) {
    const { token } = await adminSession();
    const res = await rawRequest(method, path, token, data);
    if (res.status() !== 429 || attempt >= 3) return res;
    const wait = TIMEOUTS.rateLimitWait * attempt;
    test.info().setTimeout(test.info().timeout + wait + 30_000);
    await sleep(wait);
  }
}

/** Token of a signed-in user (for "user role cannot ..." API cases). */
export async function tokenOf(creds: Credentials): Promise<string> {
  return (await signIn(creds)).token;
}

/** Notes an API answer in the report (status and the start of the body). */
export async function noteResponse(what: string, res: APIResponse): Promise<string> {
  const body = await res.text();
  test.info().annotations.push({ type: 'response', description: `${what}: ${res.status()} ${body.slice(0, 160)}` });
  return body;
}

/** The request was refused with one of `allowed` and returned none of the protected data. */
export async function expectRefused(res: APIResponse, allowed: number[], what: string, dataPattern?: RegExp): Promise<void> {
  const body = await noteResponse(what, res);
  expect(allowed, `${what}: status ${res.status()} (expected ${allowed.join('/')})`).toContain(res.status());
  if (dataPattern) expect(body, `${what}: no protected data returned`).not.toMatch(dataPattern);
}

// ---------------------------------------------------------------- ERP snapshot and schema

/** GET /api/data/snapshot as the admin. */
export async function snapshot(): Promise<Snapshot> {
  const res = await adminRequest('GET', '/api/data/snapshot');
  expect(res.status(), 'GET /api/data/snapshot').toBe(200);
  return res.json();
}

export async function tableRows(table: TableName): Promise<Row[]> {
  return (await snapshot()).tables[table] ?? [];
}

/** Record count per collection, from the snapshot (the MongoDB documents the app serves). */
export async function serverCounts(): Promise<Record<TableName, number>> {
  const { tables } = await snapshot();
  return Object.fromEntries(COLLECTIONS.map((c) => [c.table, (tables[c.table] ?? []).length])) as Record<TableName, number>;
}

export interface ColumnInfo {
  name: string;
  /** Declared type, upper case (TEXT, VARCHAR(60), DATE, INTEGER, REAL, DECIMAL(12,2) ...). */
  type: string;
  notNull: boolean;
  primaryKey: boolean;
  unique: boolean;
  /** Allowed values from a CHECK (col IN (...)) constraint, if any. */
  allowed?: string[];
}

export interface ForeignKey {
  column: string;
  table: string;
  refColumn: string;
}

export interface TableInfo {
  name: string;
  columns: ColumnInfo[];
  foreignKeys: ForeignKey[];
  primaryKey: string;
}

/** Splits on commas that are not inside parentheses or quotes. */
function splitTopLevel(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quote = '';
  let current = '';
  for (const ch of text) {
    if (quote) {
      if (ch === quote) quote = '';
    } else if (ch === "'" || ch === '"' || ch === '`') quote = ch;
    else if (ch === '(') depth++;
    else if (ch === ')') depth--;
    if (ch === ',' && depth === 0 && !quote) {
      parts.push(current.trim());
      current = '';
    } else current += ch;
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

const unquote = (name: string) => name.replace(/^["'`[]|["'`\]]$/g, '');
const valuesIn = (list: string) => splitTopLevel(list).map((v) => v.trim().replace(/^'|'$/g, '').replace(/''/g, "'"));

/** Columns, primary key and foreign keys of every table, from the CREATE TABLE statements of the snapshot schema. */
export function parseSchema(schema: string): Record<string, TableInfo> {
  const tables: Record<string, TableInfo> = {};
  const createRe = /CREATE TABLE(?: IF NOT EXISTS)?\s+["'`]?(\w+)["'`]?\s*\(/gi;
  let match: RegExpExecArray | null;
  while ((match = createRe.exec(schema))) {
    // Body: up to the matching closing parenthesis.
    let depth = 1;
    let i = createRe.lastIndex;
    for (; i < schema.length && depth > 0; i++) {
      if (schema[i] === '(') depth++;
      else if (schema[i] === ')') depth--;
    }
    const body = schema.slice(createRe.lastIndex, i - 1);
    const info: TableInfo = { name: match[1], columns: [], foreignKeys: [], primaryKey: '' };
    for (const part of splitTopLevel(body)) {
      const upper = part.toUpperCase();
      let m: RegExpMatchArray | null;
      if ((m = part.match(/^(?:CONSTRAINT\s+\w+\s+)?FOREIGN KEY\s*\(([^)]+)\)\s*REFERENCES\s+["'`]?(\w+)["'`]?\s*\(([^)]+)\)/i))) {
        info.foreignKeys.push({ column: unquote(m[1].trim()), table: m[2], refColumn: unquote(m[3].trim()) });
      } else if ((m = part.match(/^(?:CONSTRAINT\s+\w+\s+)?PRIMARY KEY\s*\(([^)]+)\)/i))) {
        const first = unquote(m[1].split(',')[0].trim());
        info.primaryKey = first;
        const col = info.columns.find((c) => c.name === first);
        if (col) col.primaryKey = true;
      } else if ((m = part.match(/^(?:CONSTRAINT\s+\w+\s+)?UNIQUE\s*\(([^)]+)\)/i))) {
        // composite unique - noted on the first column only when single
        const cols = m[1].split(',').map((c) => unquote(c.trim()));
        if (cols.length === 1) {
          const col = info.columns.find((c) => c.name === cols[0]);
          if (col) col.unique = true;
        }
      } else if ((m = part.match(/^(?:CONSTRAINT\s+\w+\s+)?CHECK\s*\(\s*["'`]?(\w+)["'`]?\s+IN\s*\(([^)]*)\)\s*\)/i))) {
        const col = info.columns.find((c) => c.name === m![1]);
        if (col) col.allowed = valuesIn(m[2]);
      } else if (!/^(CONSTRAINT|CHECK|UNIQUE|PRIMARY|FOREIGN)\b/i.test(part)) {
        const name = unquote(part.split(/\s+/)[0]);
        const typeMatch = part.slice(part.split(/\s+/)[0].length).trim().match(/^([A-Za-z]+(?:\s*\([^)]*\))?)/);
        const column: ColumnInfo = {
          name,
          type: (typeMatch?.[1] ?? '').toUpperCase().replace(/\s+/g, ''),
          notNull: /\bNOT NULL\b/.test(upper),
          primaryKey: /\bPRIMARY KEY\b/.test(upper),
          unique: /\bUNIQUE\b/.test(upper),
        };
        const check = part.match(/CHECK\s*\(\s*["'`]?(\w+)["'`]?\s+IN\s*\(([^)]*)\)\s*\)/i);
        if (check && check[1] === name) column.allowed = valuesIn(check[2]);
        const ref = part.match(/REFERENCES\s+["'`]?(\w+)["'`]?\s*\(([^)]+)\)/i);
        if (ref) info.foreignKeys.push({ column: name, table: ref[1], refColumn: unquote(ref[2].trim()) });
        if (column.primaryKey) info.primaryKey = name;
        info.columns.push(column);
      }
    }
    if (!info.primaryKey && info.columns[0]) info.primaryKey = info.columns[0].name;
    tables[info.name] = info;
  }
  return tables;
}

/** Schema of one table (columns, primary key, foreign keys). */
export async function tableInfo(table: TableName, snap?: Snapshot): Promise<TableInfo> {
  const info = parseSchema((snap ?? (await snapshot())).schema)[table];
  expect(info, `schema has table ${table}`).toBeTruthy();
  return info;
}

/** The first column of `table` whose name matches one of the patterns (in order). Fails clearly when none does. */
export function findColumn(info: TableInfo, ...patterns: RegExp[]): string {
  for (const pattern of patterns) {
    const col = info.columns.find((c) => pattern.test(c.name));
    if (col) return col.name;
  }
  throw new Error(`${info.name} has no column like ${patterns.join(' / ')} (columns: ${info.columns.map((c) => c.name).join(', ')})`);
}

export function maybeColumn(info: TableInfo, ...patterns: RegExp[]): string | undefined {
  try {
    return findColumn(info, ...patterns);
  } catch {
    return undefined;
  }
}

/**
 * An id that does not exist yet, in the same style as the existing ones: same prefix and digit
 * count, taken from the TOP of the range (C030 -> C999, INV-00012 -> INV-99999), so it never takes
 * the id the app would give the next real record.
 */
export function nextFreeId(existing: string[], taken: Set<string> = new Set()): string {
  const sample = existing.find((id) => /\d+$/.test(id)) ?? 'PW0001';
  const [, prefix, digits] = sample.match(/^(.*?)(\d+)$/)!;
  const used = new Set([...existing, ...taken].map((id) => id.toUpperCase()));
  for (let n = 10 ** digits.length - 1; n > 0; n--) {
    const id = `${prefix}${String(n).padStart(digits.length, '0')}`;
    if (!used.has(id.toUpperCase())) return id;
  }
  return `${prefix}${Date.now()}`;
}

/** Ids handed out in this worker (so two records made in one test never get the same id). */
const handedOut = new Set<string>();

/**
 * `table/id` keys the tests chose themselves and knew were unused at the time (freshId, markOurs).
 * Cleanup may delete these even when the record has no "PW " text (payments, budgets, fx rates ...).
 */
const ourIds = new Set<string>();
const ourKey = (table: string, id: string) => `${table}/${id}`;

/** Marks `table/id` as created by the tests. Call it only for an id checked to be unused. */
export function markOurs(table: TableName, id: string): void {
  ourIds.add(ourKey(table, String(id)));
}

/** A new unused primary key for `table`. */
export async function freshId(table: TableName, snap?: Snapshot): Promise<string> {
  const s = snap ?? (await snapshot());
  const info = await tableInfo(table, s);
  const id = nextFreeId((s.tables[table] ?? []).map((r) => String(r[info.primaryKey])), handedOut);
  handedOut.add(id.toUpperCase());
  markOurs(table, id);
  return id;
}

/**
 * A valid record for `table`: a copy of an existing record (so every foreign key and fixed-list value
 * is valid) with a new primary key, unique text in name-like columns, and `changes` applied.
 * `from` picks the record to copy (default: the first one).
 */
export async function validRecord(table: TableName, changes: Row = {}, from?: (row: Row) => boolean): Promise<Row> {
  const s = await snapshot();
  const info = await tableInfo(table, s);
  const rows = s.tables[table] ?? [];
  const source = (from ? rows.find(from) : undefined) ?? rows[0];
  expect(source, `${table} has a record to copy`).toBeTruthy();
  const record: Row = {};
  for (const col of info.columns) record[col.name] = source[col.name] ?? null;
  record[info.primaryKey] = await freshId(table, s);
  const id = String(record[info.primaryKey]);
  for (const col of info.columns) {
    const value = record[col.name];
    if (col.primaryKey || info.foreignKeys.some((fk) => fk.column === col.name) || col.allowed || typeof value !== 'string') continue;
    // Name-like text: "PW <id> <old name>" (also how leftovers are recognised). Codes / numbers: "<old>-<id>".
    if (/(^|_)(name|title|description|memo)$/.test(col.name)) record[col.name] = `PW ${id} ${value}`.slice(0, 60);
    else if (/(^|_)(code|number|no|sku|reference|ref)$/.test(col.name)) record[col.name] = `${value}-${id}`.slice(0, 40);
  }
  // The server refuses a record identical to an existing one apart from its id ("An identical ... record
  // already exists"). Tables with no name-like column (payments, fx rates ...) get an amount that differs.
  if (!Object.values(record).some((v) => typeof v === 'string' && v.startsWith('PW '))) {
    const amount = info.columns.find(
      (c) => !c.primaryKey && typeof record[c.name] === 'number' && /amount|total|rate|price|cost|value|debit|credit|qty|quantity/.test(c.name),
    );
    if (amount) record[amount.name] = Number(record[amount.name]) + 1;
  }
  return { ...record, ...changes };
}

/** POST /api/data/records { table, record } as the admin (or with `token`). */
export async function postRecord(table: string, record: unknown, token?: string | null): Promise<APIResponse> {
  if (token === undefined) return adminRequest('POST', '/api/data/records', { table, record });
  return rawRequest('POST', '/api/data/records', token ?? undefined, { table, record });
}

/** DELETE /api/data/records/:table/:id as the admin. */
export async function deleteRecordApi(table: string, id: string): Promise<APIResponse> {
  return adminRequest('DELETE', `/api/data/records/${encodeURIComponent(table)}/${encodeURIComponent(id)}`);
}

/** Records in `table` whose primary key is `id` (case-insensitive and trimmed when `loose`). */
export async function recordsWithId(table: TableName, id: string, loose = false): Promise<Row[]> {
  const s = await snapshot();
  const info = await tableInfo(table, s);
  const norm = (v: unknown) => (loose ? String(v).trim().toUpperCase() : String(v));
  return (s.tables[table] ?? []).filter((r) => norm(r[info.primaryKey]) === norm(id));
}

/** Records in `table` where `column` equals `value`. */
export async function recordsWhere(table: TableName, column: string, value: unknown): Promise<Row[]> {
  return (await tableRows(table)).filter((r) => String(r[column]) === String(value));
}

/**
 * ERP records created by one test. Everything tracked here is deleted after the test (the delete also
 * removes records that depend on it), so the sample data stays as it was.
 */
export class TempRecords {
  private readonly tracked: { table: TableName; id: string }[] = [];

  track(table: TableName, id: string): string {
    this.tracked.push({ table, id: String(id) });
    return String(id);
  }

  /** Creates a valid record through the API and tracks it. Returns the record sent. */
  async create(table: TableName, changes: Row = {}, from?: (row: Row) => boolean): Promise<Row> {
    const record = await validRecord(table, changes, from);
    const info = await tableInfo(table);
    this.track(table, String(record[info.primaryKey]));
    const res = await postRecord(table, record);
    expect(res.status(), `create ${table} record: ${await res.text()}`).toBeLessThan(300);
    return record;
  }

  /**
   * Deletes the tracked records, but ONLY records that are safe to delete:
   *   - a record with exactly this id exists (the server trims / matches ids loosely, so deleting " C001 "
   *     could delete the sample company C001 and, through the cascade, everything linked to it),
   *   - it carries the tests' "PW " marker, or its id is one the tests chose as unused (freshId / markOurs),
   *   - no sample record (neither marked nor ours) depends on it (an overwritten sample record keeps its sample children).
   * Anything skipped is noted in the report with a request to run Restore sample ERP data.
   */
  async cleanup(): Promise<void> {
    if (!this.tracked.length) return;
    let snap: Snapshot;
    try {
      snap = await snapshot();
    } catch (error) {
      test.info().annotations.push({ type: 'cleanup', description: `Could not read ERP data for cleanup: ${error}` });
      return;
    }
    const schema = parseSchema(snap.schema);
    const pwText = (row: Row) => Object.values(row).some((v) => typeof v === 'string' && v.startsWith('PW '));
    const marked = (row: Row, table: string, pk: string) => pwText(row) || ourIds.has(ourKey(table, String(row[pk])));
    const skip = (table: string, id: string, why: string) =>
      test.info().annotations.push({
        type: 'cleanup',
        description: `Did not delete ${table}/${JSON.stringify(id)}: ${why}. If sample data was changed, run Settings > Restore sample ERP data.`,
      });
    // Newest first: children before the records they depend on.
    for (const { table, id } of [...this.tracked].reverse()) {
      const info = schema[table];
      const row = info && (snap.tables[table] ?? []).find((r) => String(r[info.primaryKey]) === id);
      if (!row) continue; // never created (rejected) - nothing to delete, and a loose match must not be deleted
      if (!marked(row, table, info.primaryKey)) {
        skip(table, id, 'the record with this id is not one the tests created');
        continue;
      }
      const sampleChildren = Object.values(schema).flatMap((child) =>
        child.foreignKeys
          .filter((fk) => fk.table === table)
          .flatMap((fk) =>
            (snap.tables[child.name] ?? [])
              .filter((r) => String(r[fk.column]) === id && !marked(r, child.name, child.primaryKey))
              .map(() => child.name),
          ),
      );
      if (sampleChildren.length) {
        skip(table, id, `${sampleChildren.length} sample records depend on it (${[...new Set(sampleChildren)].join(', ')})`);
        continue;
      }
      try {
        const res = await deleteRecordApi(table, id);
        if (res.status() >= 300 && res.status() !== 404) throw new Error(`${res.status()} ${await res.text()}`);
      } catch (error) {
        test.info().annotations.push({ type: 'cleanup', description: `Could not delete ${table}/${id}: ${error}` });
      }
    }
    this.tracked.length = 0;
  }
}

/** Deletes records left by earlier runs (primary key at the top of the id range and a "PW " name). */
export async function deleteLeftoverRecords(): Promise<void> {
  const s = await snapshot();
  const schema = parseSchema(s.schema);
  for (const c of [...COLLECTIONS].reverse()) {
    const info = schema[c.table];
    if (!info) continue;
    for (const row of s.tables[c.table] ?? []) {
      const looksLikeOurs = Object.values(row).some((v) => typeof v === 'string' && /^PW /.test(v));
      if (looksLikeOurs) await deleteRecordApi(c.table, String(row[info.primaryKey])).catch(() => undefined);
    }
  }
}

// ---------------------------------------------------------------- Restore sample data

/** POST /api/admin/restore-db as the admin. */
export async function restoreSampleData(): Promise<void> {
  const res = await adminRequest('POST', '/api/admin/restore-db');
  expect(res.status(), `restore sample ERP data: ${await res.text()}`).toBeLessThan(300);
}

// ---------------------------------------------------------------- Settings (policy)

/** Current user-permission settings, as the server gives them (GET /api/auth/me). */
export async function getPolicy(): Promise<Policy> {
  const res = await adminRequest('GET', '/api/auth/me');
  expect(res.status(), 'GET /api/auth/me').toBe(200);
  const body = await res.json();
  const policy = body.policy ?? body.user?.policy;
  expect(policy, 'GET /api/auth/me returns the policy').toBeTruthy();
  return Object.fromEntries(POLICY_KEYS.map((k) => [k, !!policy[k]])) as Policy;
}

/** PUT /api/admin/policy as the admin (or with `token`; null = no token). */
export async function putPolicy(body: unknown, token?: string | null): Promise<APIResponse> {
  if (token === undefined) return adminRequest('PUT', '/api/admin/policy', body);
  return rawRequest('PUT', '/api/admin/policy', token ?? undefined, body);
}

export async function setPolicy(changes: Partial<Policy>): Promise<Policy> {
  const res = await putPolicy(changes);
  expect(res.status(), `set policy ${JSON.stringify(changes)}: ${await res.text()}`).toBeLessThan(300);
  return getPolicy();
}

/**
 * Remembers the permission settings before the test and puts them back afterwards, so a test that
 * turns a permission off never leaves it off for other tests or real users.
 */
export class PolicyGuard {
  private original?: Policy;

  async remember(): Promise<Policy> {
    this.original ??= await getPolicy();
    return this.original;
  }

  async set(changes: Partial<Policy>): Promise<Policy> {
    await this.remember();
    return setPolicy(changes);
  }

  async restore(): Promise<void> {
    if (!this.original) return;
    try {
      await setPolicy(this.original);
    } catch (error) {
      test.info().annotations.push({ type: 'cleanup', description: `Could not restore the permissions: ${error}` });
    }
  }
}

/** Every key the policy request accepted must still be a boolean, and nothing else may be stored. */
export function isCleanPolicy(policy: Record<string, unknown>): boolean {
  return POLICY_KEYS.every((k) => typeof policy[k] === 'boolean') && !('isAdmin' in policy);
}

export type { Policy, PolicyKey };

// ---------------------------------------------------------------- Audit log

/** Ids of the audit entries that exist now; pass to auditSince() later. */
export async function auditMark(): Promise<Set<string>> {
  return new Set((await getAudit()).map((a) => a.id));
}

/** Audit entries added after `mark` was taken (newest first). */
export async function auditSince(mark: Set<string>): Promise<AuditEntry[]> {
  return (await getAudit()).filter((a) => !mark.has(a.id));
}

/** Waits until an audit entry matching `match` has been added since `mark`; returns it. */
export async function waitForAudit(mark: Set<string>, match: (a: AuditEntry) => boolean, what: string, timeout = 30_000): Promise<AuditEntry> {
  let found: AuditEntry | undefined;
  await expect
    .poll(
      async () => {
        found = (await auditSince(mark)).find(match);
        return !!found;
      },
      { message: `audit entry: ${what}`, timeout },
    )
    .toBe(true);
  return found!;
}

/** Records an action of the signed-in user the way the app does (POST /api/auth/event). */
export async function postAuditEvent(token: string | undefined, action: string, detail: string, extra: Row = {}): Promise<APIResponse> {
  return rawRequest('POST', '/api/auth/event', token, { action, detail, ...extra });
}
