// Business rules for ERP records added through POST /api/data/records.
// The schema (data/erp_copilot_mysql.sql) gives column types, required fields and links; the rules below
// add what a schema can't say: fixed lists, number ranges, date formats and checks across records.

// Columns that only accept these values (matched without regard to case, stored as listed).
const ALLOWED = {
  partners: { partner_type: ['Customer', 'Vendor'] },
  documents: { doc_type: ['Invoice', 'Bill'] },
  chart_of_accounts: { account_type: ['Asset', 'Liability', 'Equity', 'Income', 'Expense'] },
};

// Columns picked from a list of known values. New values are allowed, but a value that differs from an
// existing one only in case or spacing ("india", "zoho  books") is stored with the existing spelling.
const LIST_COLUMNS = {
  companies: ['industry', 'country', 'city', 'erp_system', 'legacy_system', 'implementation_status'],
  erp_modules: ['module_name', 'status'],
  chart_of_accounts: ['account_subtype'],
  partners: ['category', 'country', 'payment_terms', 'status'],
  items: ['item_type'],
  documents: ['status'],
  payments: ['method'],
  budgets: ['department'],
};

// Currency codes are stored in capitals ("inr" -> "INR").
const CODE_COLUMNS = new Set(['currency']);

// Codes that must be unique within a company (the same code may be used by another company).
const UNIQUE_IN_COMPANY = {
  chart_of_accounts: { account_number: 'account number' },
  items: { sku: 'SKU' },
};

// Number ranges. `gt` means "greater than", `min` "at least", `max` "less than".
const MAX_AMOUNT = 1e12;
const YEAR = { year: [1900, 2100] };
const NUMBER_RULES = {
  companies: { employees: { min: 0 }, subsidiaries: { min: 0 } },
  erp_modules: { licenses: { min: 0 } },
  chart_of_accounts: { is_active: { oneOf: [0, 1] } },
  partners: { credit_limit: { min: 0 } },
  items: { unit_price: { min: 0 }, unit_cost: { min: 0 } },
  documents: { amount: { min: 0 }, tax_amount: { min: 0 }, total: { gt: 0 } },
  payments: { amount: { gt: 0 } },
  journal_entries: { debit: { min: 0 }, credit: { min: 0 } },
  financial_statements: { fiscal_year: YEAR },
  budgets: { fiscal_year: YEAR, budget_amount: { min: 0 }, actual_amount: { min: 0 } },
  fx_rates: { usd_rate: { gt: 0 } },
};

const DAYS_IN_MONTH = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// What one record of each collection is called in messages.
const RECORD_NAMES = {
  companies: 'company',
  erp_modules: 'ERP module',
  chart_of_accounts: 'account',
  partners: 'business partner',
  items: 'item',
  documents: 'invoice or bill',
  payments: 'payment',
  journal_entries: 'journal entry',
  financial_statements: 'financial statement',
  budgets: 'budget',
  fx_rates: 'exchange rate',
};
const anA = (noun) => (/^[aeiou]|^ERP/i.test(noun) ? 'An ' : 'A ') + noun;
// Field names in messages: usd_rate -> 'USD rate', the rest with spaces.
const LABELS = { usd_rate: 'USD rate', doc_date: 'document date', je_date: 'entry date', company_id: 'company ID' };
const label = (name) => LABELS[name] || name.replace(/_/g, ' ');
const escapeRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// Matches a whole value without regard to case (for ids and list values).
const sameText = (value) => ({ $regex: '^' + escapeRe(value) + '$', $options: 'i' });
const fmtNumber = (n) => Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 });

function isRealDate(value) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return false;
  const [y, mo, d] = [+m[1], +m[2], +m[3]];
  const date = new Date(Date.UTC(y, mo - 1, d));
  return y >= 1900 && y <= 2100 && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d;
}

// "MM-DD" with a real month and day ("02-29" is allowed: it exists in leap years).
function isMonthDay(value) {
  const m = /^(\d{2})-(\d{2})$/.exec(value);
  if (!m) return false;
  const [mo, d] = [+m[1], +m[2]];
  return mo >= 1 && mo <= 12 && d >= 1 && d <= DAYS_IN_MONTH[mo - 1];
}

function decimalLimit(type) {
  const m = /^DECIMAL\((\d+),\s*(\d+)\)/i.exec(type);
  return m ? Math.pow(10, Number(m[1]) - Number(m[2])) : Infinity;
}

// Collects field errors; the first message of each field wins.
function errorBag() {
  const fields = {};
  const messages = [];
  return {
    fields,
    messages,
    add(name, field, message) {
      if (fields[name]) return;
      fields[name] = field;
      messages.push(message);
    },
    get any() {
      return messages.length > 0;
    },
  };
}

// One message for the banner: every missing field at once, otherwise the first problem.
function bannerMessage(bag, missing) {
  if (missing.length > 1) return 'Fill in the required fields: ' + missing.map(label).join(', ') + '.';
  return bag.messages[0];
}

/**
 * Checks a record for `table`. `metadata` is the table's columns and foreign keys.
 * Returns { status, body } for an error, or { fields } with the cleaned values to store.
 */
async function checkRecord(db, table, metadata, record) {
  const columns = new Map(metadata.columns.map((column) => [column.name, column]));
  const fields = {};
  const bag = errorBag();
  const missing = [];

  // 1. Shape: known columns and plain values only.
  for (const [name, value] of Object.entries(record)) {
    if (!columns.has(name) || name === '_id') {
      return { status: 400, body: { error: 'validation', message: `Field “${name}” is not valid for ${table}.` } };
    }
    if (value !== null && !['string', 'number', 'boolean'].includes(typeof value)) {
      return { status: 400, body: { error: 'validation', message: `Field “${name}” must be a simple value.` } };
    }
  }

  // 2. Types and required fields (every field is checked, so the form can mark them all).
  for (const column of metadata.columns) {
    const { name } = column;
    const raw = record[name];
    const text = raw == null ? '' : String(raw).trim();
    if (text === '') {
      fields[name] = null;
      if (column.required) {
        missing.push(name);
        bag.add(name, 'Required', `Field “${name}” is required.`);
      }
      continue;
    }
    if (/^(INTEGER|REAL|NUMERIC|DECIMAL)/i.test(column.type)) {
      const whole = /^INTEGER/i.test(column.type);
      const numeric = typeof raw === 'number' ? raw : Number(text);
      if (!Number.isFinite(numeric) || (whole && !Number.isInteger(numeric))) {
        bag.add(name, 'Enter a valid number', `Field “${name}” must be a valid ${whole ? 'whole number' : 'number'}.`);
        continue;
      }
      fields[name] = numeric;
    } else {
      fields[name] = CODE_COLUMNS.has(name) ? text.toUpperCase() : text;
    }
  }
  if (bag.any) return invalid(bag, missing);

  // 3. Values of each field on its own.
  for (const [name, allowed] of Object.entries(ALLOWED[table] || {})) {
    if (fields[name] == null) continue;
    const match = allowed.find((value) => value.toLowerCase() === String(fields[name]).toLowerCase());
    if (match) fields[name] = match;
    else
      bag.add(
        name,
        `Use ${allowed.join(', ').replace(/, ([^,]*)$/, ' or $1')}`,
        `Field “${name}” must be one of: ${allowed.join(', ')}.`,
      );
  }
  for (const name of LIST_COLUMNS[table] || []) {
    if (fields[name] == null) continue;
    const typed = String(fields[name]).replace(/\s+/g, ' ');
    const known = await db.collection(table).distinct(name);
    const match = known.find((value) => typeof value === 'string' && value.toLowerCase() === typed.toLowerCase());
    fields[name] = match || typed;
  }
  for (const column of metadata.columns) {
    const { name, type } = column;
    const value = fields[name];
    if (value == null) continue;
    if (typeof value === 'number') {
      const rule = (NUMBER_RULES[table] || {})[name] || {};
      const limit = Math.min(decimalLimit(type), /^DECIMAL\(15,/i.test(type) ? MAX_AMOUNT : Infinity);
      if (rule.oneOf && !rule.oneOf.includes(value)) {
        bag.add(name, `Use ${rule.oneOf.join(' or ')}`, `${cap(label(name))} must be ${rule.oneOf.join(' or ')}.`);
      } else if (rule.gt != null && !(value > rule.gt)) {
        bag.add(name, `Must be greater than ${rule.gt}`, `${cap(label(name))} must be greater than ${rule.gt}.`);
      } else if (rule.year && (value < rule.year[0] || value > rule.year[1])) {
        bag.add(
          name,
          `Use a year from ${rule.year[0]} to ${rule.year[1]}`,
          `${cap(label(name))} must be a year from ${rule.year[0]} to ${rule.year[1]}.`,
        );
      } else if (rule.min != null && value < rule.min) {
        bag.add(name, `Can’t be negative`, `${cap(label(name))} can’t be negative.`);
      } else if (Math.abs(value) >= limit) {
        bag.add(
          name,
          `Must be less than ${fmtNumber(limit)}`,
          `${cap(label(name))} must be less than ${fmtNumber(limit)}.`,
        );
      }
    } else if (/^DATE$/i.test(type)) {
      if (!isRealDate(value))
        bag.add(
          name,
          'Enter a real date (YYYY-MM-DD)',
          `${cap(label(name))} must be a real date in the YYYY-MM-DD format.`,
        );
    } else if (name === 'fiscal_year_start') {
      if (!isMonthDay(value))
        bag.add(
          name,
          'Use the MM-DD format, e.g. 04-01',
          'Fiscal year start must be a real month and day in the MM-DD format, e.g. 04-01.',
        );
    } else if (name === 'period' && table === 'journal_entries') {
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(value))
        bag.add(name, 'Use the YYYY-MM format, e.g. 2026-04', 'Period must be in the YYYY-MM format, e.g. 2026-04.');
    } else if (name === 'contact_email') {
      if (!EMAIL.test(value))
        bag.add(name, 'Enter a valid email address', 'Contact email must be a valid email address.');
    } else if (name === 'currency' && table === 'fx_rates') {
      if (!/^[A-Z]{3}$/.test(value))
        bag.add(name, 'Use a 3-letter code, e.g. JPY', 'Currency must be a 3-letter ISO code, e.g. JPY.');
    }
  }

  // 4. Rules across fields of the record.
  if (table === 'documents' && fields.doc_date && fields.due_date && !bag.fields.doc_date && !bag.fields.due_date) {
    if (fields.due_date < fields.doc_date)
      bag.add('due_date', 'Can’t be before the document date', 'The due date can’t be before the document date.');
  }
  if (table === 'journal_entries' && !bag.fields.debit && !bag.fields.credit) {
    const debit = fields.debit || 0;
    const credit = fields.credit || 0;
    if (debit > 0 && credit > 0) {
      bag.add(
        'credit',
        'Enter a debit or a credit, not both',
        'A journal line is either a debit or a credit: enter one amount and leave the other at 0.',
      );
    } else if (debit === 0 && credit === 0) {
      bag.add('debit', 'Enter a debit or a credit amount', 'Enter a debit or a credit amount greater than 0.');
    }
  }
  if (bag.any) return invalid(bag, missing);

  // An invoice or bill without a currency is in its company's currency.
  if (table === 'documents' && fields.currency == null && fields.company_id) {
    const company =
      (await db.collection('companies').findOne({ company_id: fields.company_id })) ||
      (await db.collection('companies').findOne({ company_id: sameText(fields.company_id) }));
    if (company && company.currency) fields.currency = company.currency;
  }

  // 5. Links to other records (matched without regard to case, stored with the linked record's spelling).
  for (const foreignKey of metadata.foreignKeys) {
    const value = fields[foreignKey.column];
    if (value == null) continue;
    const target = db.collection(foreignKey.table);
    const referenced =
      (await target.findOne({ [foreignKey.targetColumn]: value })) ||
      (typeof value === 'string' ? await target.findOne({ [foreignKey.targetColumn]: sameText(value) }) : null);
    if (referenced) fields[foreignKey.column] = referenced[foreignKey.targetColumn];
    if (!referenced || (fields.company_id && referenced.company_id && referenced.company_id !== fields.company_id)) {
      const message =
        foreignKey.column === 'currency'
          ? `There is no exchange rate for ${value}. Add it in Exchange Rates first.`
          : `The selected ${label(foreignKey.column)} is not available for this company.`;
      bag.add(
        foreignKey.column,
        foreignKey.column === 'currency' ? 'No exchange rate for this currency' : 'Choose a record for this company',
        message,
      );
      continue;
    }
    // An invoice must belong to a customer and a bill to a vendor.
    if (table === 'documents' && foreignKey.table === 'partners') {
      const expected = { Invoice: 'Customer', Bill: 'Vendor' }[fields.doc_type];
      if (expected && referenced.partner_type !== expected) {
        bag.add(
          'partner_id',
          `Choose a ${expected.toLowerCase()}`,
          `${fields.doc_type === 'Invoice' ? 'An invoice' : 'A bill'} must be linked to a ${expected.toLowerCase()}.`,
        );
      }
    }
    // A payment can't be more than what is still open on its invoice or bill.
    if (table === 'payments' && foreignKey.table === 'documents' && fields.amount != null) {
      const earlier = await db
        .collection('payments')
        .find({ document_id: referenced.document_id }, { projection: { _id: 0, amount: 1 } })
        .toArray();
      const paid = earlier.reduce((sum, payment) => sum + (Number(payment.amount) || 0), 0);
      const open = Math.round((Number(referenced.total || 0) - paid) * 100) / 100;
      if (fields.amount > open + 0.005) {
        bag.add(
          'amount',
          `More than the open balance (${fmtNumber(Math.max(open, 0))})`,
          open > 0
            ? `This payment is more than the open balance of ${fmtNumber(open)} on ${referenced.document_id}.`
            : `${referenced.document_id} is already fully paid.`,
        );
      }
    }
  }
  if (bag.any) return invalid(bag, missing);

  // 6. Duplicates (409). Ids are compared without regard to case or surrounding spaces.
  const primaryKey = metadata.columns.find((column) => column.primaryKey).name;
  const what = RECORD_NAMES[table] || table;
  const existing = await db.collection(table).findOne({ [primaryKey]: sameText(fields[primaryKey]) });
  if (existing) {
    const sameId = existing[primaryKey] === fields[primaryKey];
    return conflict(
      `${anA(what)} with this ${label(primaryKey)} already exists` + (sameId ? '.' : ` (${existing[primaryKey]}).`),
      { [primaryKey]: 'This value is already in use' },
    );
  }
  for (const [name, title] of Object.entries(UNIQUE_IN_COMPANY[table] || {})) {
    if (fields[name] == null) continue;
    const clash = await db.collection(table).findOne({ company_id: fields.company_id, [name]: sameText(fields[name]) });
    if (clash) {
      return conflict(
        `${fields.company_id} already has ${anA(what).toLowerCase()} with ${title} ${clash[name]} (${clash[primaryKey]}).`,
        {
          [name]: 'Already used in this company',
        },
      );
    }
  }
  // A record that repeats every other field of an existing one is a duplicate. Not for one-value
  // tables: two currencies may share the same rate.
  const others = Object.fromEntries(Object.entries(fields).filter(([name]) => name !== primaryKey));
  if (Object.keys(others).length > 1 && (await db.collection(table).findOne(others))) {
    return conflict(`An identical ${what} already exists.`);
  }
  return { fields };
}

const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

function invalid(bag, missing) {
  return { status: 400, body: { error: 'validation', message: bannerMessage(bag, missing), fields: bag.fields } };
}

function conflict(message, fields) {
  return { status: 409, body: { error: 'validation', message, ...(fields ? { fields } : {}) } };
}

module.exports = { checkRecord, ALLOWED, LIST_COLUMNS };
