import { expect, type APIResponse, type Page, type Response } from '@playwright/test';
import {
  postRecord,
  recordsWithId,
  tableInfo,
  validRecord,
  type Row,
  type TempRecords,
} from '../../admin-common/support/panels-api';
import { collection, PANEL_TIMEOUTS, VALID_COMPANY, type TableName } from '../../admin-common/support/panels-config';
import type { ErpDataPage } from '../../admin-common/support/panels.page';

/**
 * Helpers for the ERP Data write tests (Add record, data integrity, security, performance).
 * Every record these helpers save (or try to save) is tracked in TempRecords first, so it is deleted
 * after the test even when the server wrongly accepts an invalid one.
 */

/** The sheet's valid company with a fresh id; name starts with "PW <id>" so leftovers are recognised. */
export async function qaCompany(changes: Row = {}): Promise<Row> {
  const base = await validRecord('companies');
  const id = String(base.company_id);
  return { ...base, ...VALID_COMPANY, name: `PW ${id} ${VALID_COMPANY.name}`, ...changes };
}

/** Opens a collection's records view and its Add record form. */
export async function openForm(erpData: ErpDataPage, table: TableName): Promise<void> {
  await erpData.open();
  await erpData.openCollection(collection(table).label);
  await erpData.openAddRecord();
}

/** Primary key value of a record for `table`. */
export async function idOf(table: TableName, record: Row): Promise<string> {
  const info = await tableInfo(table);
  return String(record[info.primaryKey]);
}

/** Fills the open form with `record`, tracks its id, clicks Save and returns the server's answer. */
export async function saveInForm(erpData: ErpDataPage, records: TempRecords, table: TableName, record: Row): Promise<Response | null> {
  records.track(table, await idOf(table, record));
  await erpData.form.fill(record);
  const answer = erpData.page
    .waitForResponse((r) => r.url().includes('/api/data/records') && r.request().method() === 'POST', { timeout: PANEL_TIMEOUTS.server })
    .catch(() => null);
  await erpData.form.save.click();
  const res = await answer;
  return res;
}

/** Saves a valid record through the form and expects success (toast, form closed, record on the server). */
export async function expectSavedInForm(erpData: ErpDataPage, records: TempRecords, table: TableName, record: Row): Promise<void> {
  const res = await saveInForm(erpData, records, table, record);
  expect(res, 'Save sends the record to the server').not.toBeNull();
  expect(res!.status(), `saved: ${await res!.text()}`).toBeLessThan(300);
  await expect(erpData.form.modal, 'form closes').toBeHidden({ timeout: PANEL_TIMEOUTS.ui });
  await expect(erpData.toast(/record saved/i), 'success message').toBeVisible({ timeout: PANEL_TIMEOUTS.server });
  expect(await recordsWithId(table, await idOf(table, record)), 'record stored on the server').toHaveLength(1);
}

/**
 * Saves `record` through the form and expects it to be refused: an error on the form (field error or
 * banner), the form still open, and nothing stored. `column` names the field the error should be on.
 */
export async function expectRejectedInForm(
  erpData: ErpDataPage,
  records: TempRecords,
  table: TableName,
  record: Row,
  what: string,
  column?: string,
): Promise<void> {
  const res = await saveInForm(erpData, records, table, record);
  if (res) expect(res.status(), `${what}: server refuses (${res.status()})`).toBeGreaterThanOrEqual(400);
  await expect(erpData.form.modal, `${what}: form stays open`).toBeVisible();
  if (column) await expect(erpData.form.error(column), `${what}: error on ${column}`).not.toBeEmpty({ timeout: PANEL_TIMEOUTS.ui });
  else {
    await expect
      .poll(async () => Object.keys(await erpData.form.errors()).length + (await erpData.form.banner.count()), {
        message: `${what}: an error is shown`,
        timeout: PANEL_TIMEOUTS.ui,
      })
      .toBeGreaterThan(0);
  }
  expect(await recordsWithId(table, await idOf(table, record), true), `${what}: nothing stored`).toHaveLength(0);
}

/** POSTs `record` as the admin (tracked first) and expects it refused with 4xx and not stored. */
export async function expectRejectedByApi(records: TempRecords, table: TableName, record: Row, what: string): Promise<APIResponse> {
  const id = await idOf(table, record);
  records.track(table, id);
  const res = await postRecord(table, record);
  const body = await res.text();
  expect(res.status(), `${what}: refused (${res.status()} ${body.slice(0, 120)})`).toBeGreaterThanOrEqual(400);
  expect(res.status(), `${what}: a validation error, not a server crash`).toBeLessThan(500);
  expect(await recordsWithId(table, id, true), `${what}: nothing stored`).toHaveLength(0);
  return res;
}

/** POSTs `record` as the admin (tracked first) and expects it saved. */
export async function expectSavedByApi(records: TempRecords, table: TableName, record: Row, what: string): Promise<void> {
  const id = await idOf(table, record);
  records.track(table, id);
  const res = await postRecord(table, record);
  expect(res.status(), `${what}: saved (${await res.text()})`).toBeLessThan(300);
  expect(await recordsWithId(table, id), `${what}: stored`).toHaveLength(1);
}

/** Counts POST /api/data/records requests from now on. */
export function countRecordPosts(page: Page): { count: number } {
  const counter = { count: 0 };
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().includes('/api/data/records')) counter.count++;
  });
  return counter;
}

/** A JWT with its payload changed (role: admin, far-future exp) but the old signature. */
export function tamperToken(token: string, changes: Record<string, unknown>): string {
  const [head, payload, sig] = token.split('.');
  if (!payload) return `${token}x`;
  const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  const changed = Buffer.from(JSON.stringify({ ...decoded, ...changes })).toString('base64url');
  return [head, changed, sig].join('.');
}

/** A JWT whose exp is in the past (old signature, so it must be refused either way). */
export function expiredToken(token: string): string {
  return tamperToken(token, { exp: Math.floor(Date.now() / 1000) - 3600, iat: Math.floor(Date.now() / 1000) - 7200 });
}
