import type { Row, Tables } from './admin-api';
import { BUSINESS_TIME_ZONE } from './dashboard-config';

/**
 * Expected values computed from the ERP snapshot, and the relative-time labels of
 * Recent activity. Two counting rules exist for "overdue":
 *   app rule  - what the dashboard code counts today: status = "Overdue"
 *   spec rule - what TC-055/056/058/059 describe: not paid / not voided and due before today
 */

const str = (value: unknown) => String(value ?? '');

export function documentsOf(tables: Tables, docType: 'Invoice' | 'Bill'): Row[] {
  return tables.documents.filter((d) => d.doc_type === docType);
}

/** App rule: invoices / bills whose status is "Overdue" (case-insensitive). */
export function appOverdueCount(tables: Tables, docType: 'Invoice' | 'Bill'): number {
  return documentsOf(tables, docType).filter((d) => str(d.status).toLowerCase() === 'overdue').length;
}

/** Statuses that take a document out of "money still owed". */
const CLOSED_STATUSES = new Set(['paid', 'void', 'voided', 'cancelled', 'canceled', 'draft']);
export const isUnpaid = (status: unknown) => !CLOSED_STATUSES.has(str(status).toLowerCase());

/** Spec rule: unpaid / open (incl. partly paid) and due before `today` (YYYY-MM-DD). */
export function specOverdueCount(tables: Tables, docType: 'Invoice' | 'Bill', today: string): number {
  return documentsOf(tables, docType).filter((d) => isUnpaid(d.status) && str(d.due_date) !== '' && str(d.due_date) < today)
    .length;
}

/** Companies with at least one financial statement showing a net loss. */
export function lossMakingCompanyIds(tables: Tables): string[] {
  return [...new Set(tables.financial_statements.filter((f) => Number(f.net_income) < 0).map((f) => str(f.company_id)))];
}

export function companyName(tables: Tables, companyId: string): string {
  return str(tables.companies.find((c) => c.company_id === companyId)?.name);
}

/** Every text value in the snapshot (names, IDs, statuses...) - used to spot invented names. */
export function knownValues(tables: Tables): Set<string> {
  const values = new Set<string>();
  for (const rows of Object.values(tables)) for (const row of rows) for (const v of Object.values(row)) values.add(str(v).trim());
  return values;
}

/** Document IDs of one type that are mentioned in the text (whole-word match). */
export function documentIdsIn(text: string, tables: Tables, docType: 'Invoice' | 'Bill'): string[] {
  return documentsOf(tables, docType)
    .map((d) => str(d.document_id))
    .filter((id) => new RegExp(`(^|[^A-Za-z0-9-])${id.replace(/[-]/g, '\\-')}(?![A-Za-z0-9])`).test(text));
}

/** Today's date (YYYY-MM-DD) in the business time zone. */
export function todayIn(at = new Date(), timeZone = BUSINESS_TIME_ZONE): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
}

export function addDays(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Deep copy of a row with changes (keeps every foreign key valid). */
export function cloneRow<T extends Row>(row: T, changes: Partial<T>): T {
  return { ...structuredClone(row), ...changes };
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/**
 * Expected Recent activity label for an event `ageMs` old (TC-028):
 * Just now (< 1 min), "x min ago", "x h ago", "x d ago" (< 7 days), then a date ("Dec 1").
 * Returns a RegExp because the date format depends on the browser locale.
 */
export function expectedAgoLabel(ageMs: number): RegExp {
  if (ageMs < MINUTE) return /^Just now$/;
  if (ageMs < HOUR) return new RegExp(`^${Math.floor(ageMs / MINUTE)} min ago$`);
  if (ageMs < DAY) return new RegExp(`^${Math.floor(ageMs / HOUR)} h ago$`);
  if (ageMs < 7 * DAY) return new RegExp(`^${Math.floor(ageMs / DAY)} d ago$`);
  return /^[A-Z][a-z]{2,8}\.? \d{1,2}$|^\d{1,2} [A-Z][a-z]{2,8}\.?$/;
}

/** True when `label` fits the age at either end of a time window (labels can tick over meanwhile). */
export function agoLabelMatches(label: string, ts: number, checkedFrom: number, checkedTo: number): boolean {
  return expectedAgoLabel(checkedFrom - ts).test(label) || expectedAgoLabel(checkedTo - ts).test(label);
}
