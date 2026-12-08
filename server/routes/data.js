// /api/data – the ERP database.
//   GET  /snapshot  every signed-in user (read)
//   POST /records   admins only: create a validated ERP record
//   POST /changes   admins only: deletes/updates confirmed in Chat
const crypto = require('crypto');
const router = require('express').Router();
const { getDb } = require('../db');
const { PK } = require('../erp');
const { getSchema, getTableMetadata } = require('../seed-lib');
const { requireAuth, requireAdmin } = require('../middleware/auth');
const { logEvent } = require('../audit');
const { ah } = require('../util');

const MAX_OPS = 10000;

// Allowed values for the type columns of the merged collections.
const TYPE_VALUES = {
  partners: { partner_type: ['Customer', 'Vendor'] },
  documents: { doc_type: ['Invoice', 'Bill'] },
};
const PARTNER_FOR_DOCUMENT = { Invoice: 'Customer', Bill: 'Vendor' };

// Records in other collections that reference `record` without ON DELETE CASCADE
// (e.g. companies.currency -> fx_rates). Deleting the record would leave them dangling.
async function findBlockingReferences(db, metadata, table, record) {
  const blocking = {};
  for (const [childTable, childMetadata] of Object.entries(metadata)) {
    for (const foreignKey of childMetadata.foreignKeys) {
      if (foreignKey.table !== table || foreignKey.onDelete === 'CASCADE') continue;
      const count = await db
        .collection(childTable)
        .countDocuments({ [foreignKey.column]: record[foreignKey.targetColumn] });
      if (count) blocking[childTable] = (blocking[childTable] || 0) + count;
    }
  }
  return blocking;
}

async function collectCascadeRecords(db, metadata, table, records, collected) {
  const tableRecords = collected[table] || (collected[table] = new Map());
  const primaryKey = PK[table];
  const newRecords = records.filter((record) => {
    const id = record[primaryKey];
    if (tableRecords.has(id)) return false;
    tableRecords.set(id, record);
    return true;
  });
  if (!newRecords.length) return;

  for (const [childTable, childMetadata] of Object.entries(metadata)) {
    for (const foreignKey of childMetadata.foreignKeys) {
      if (foreignKey.table !== table || foreignKey.onDelete !== 'CASCADE') continue;
      const values = [...new Set(newRecords.map((record) => record[foreignKey.targetColumn]).filter((v) => v != null))];
      if (!values.length) continue;
      const children = await db
        .collection(childTable)
        .find({ [foreignKey.column]: { $in: values } })
        .toArray();
      await collectCascadeRecords(db, metadata, childTable, children, collected);
    }
  }
}

function cascadeDeleteOrder(rootTable, metadata) {
  const visited = new Set();
  const order = [];
  function visit(table) {
    if (visited.has(table)) return;
    visited.add(table);
    for (const [childTable, childMetadata] of Object.entries(metadata)) {
      if (childMetadata.foreignKeys.some((key) => key.table === table && key.onDelete === 'CASCADE')) {
        visit(childTable);
      }
    }
    order.push(table);
  }
  visit(rootTable);
  return order;
}

// The snapshot is cached in memory with an ETag, so an unchanged reload gets a quick 304.
// ERP data is only written through this router (and by the seed at startup, before any request).
let snapCache = null; // { etag, body }
const clearSnapshotCache = () => {
  snapCache = null;
};

// Any change to ERP data clears the cache.
router.use((req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') clearSnapshotCache();
  next();
});

router.get(
  '/snapshot',
  requireAuth,
  ah(async (req, res) => {
    if (!snapCache) {
      const db = getDb();
      const names = Object.keys(PK);
      // Read the collections in parallel: one round trip to MongoDB instead of eleven in a row.
      const rows = await Promise.all(
        names.map((t) =>
          db
            .collection(t)
            .find({}, { projection: { _id: 0 } })
            .toArray(),
        ),
      );
      const body = JSON.stringify({
        schema: getSchema(),
        tables: Object.fromEntries(names.map((t, i) => [t, rows[i]])),
      });
      snapCache = { body, etag: '"' + crypto.createHash('sha1').update(body).digest('base64') + '"' };
    }
    // Overrides the API-wide no-store: the browser may keep it, but must revalidate every time.
    res.set({ ETag: snapCache.etag, 'Cache-Control': 'private, no-cache' });
    if (req.headers['if-none-match'] === snapCache.etag) return res.status(304).end();
    res.type('application/json').send(snapCache.body);
  }),
);

router.post(
  '/records',
  requireAuth,
  requireAdmin,
  ah(async (req, res) => {
    const { table, record } = req.body || {};
    if (!Object.prototype.hasOwnProperty.call(PK, table)) {
      return res.status(400).json({ error: 'validation', message: 'Choose a valid ERP data section.' });
    }
    if (!record || typeof record !== 'object' || Array.isArray(record)) {
      return res.status(400).json({ error: 'validation', message: 'Enter record fields.' });
    }

    const metadata = (await getTableMetadata())[table];
    const columns = new Map(metadata.columns.map((column) => [column.name, column]));
    const fields = {};
    for (const [name, value] of Object.entries(record)) {
      const column = columns.get(name);
      if (!column || name === '_id') {
        return res.status(400).json({ error: 'validation', message: `Field “${name}” is not valid for ${table}.` });
      }
      if (value !== null && !['string', 'number', 'boolean'].includes(typeof value)) {
        return res.status(400).json({ error: 'validation', message: `Field “${name}” must be a simple value.` });
      }
      if (value == null || value === '') {
        if (column.required) {
          return res
            .status(400)
            .json({ error: 'validation', message: `Field “${name}” is required.`, fields: { [name]: 'Required' } });
        }
        fields[name] = null;
        continue;
      }

      if (/^(INTEGER|REAL|NUMERIC|DECIMAL)/i.test(column.type)) {
        const numeric = Number(value);
        if (!Number.isFinite(numeric) || (/^INTEGER/i.test(column.type) && !Number.isInteger(numeric))) {
          return res.status(400).json({
            error: 'validation',
            message: `Field “${name}” must be a valid ${/^INTEGER/i.test(column.type) ? 'whole number' : 'number'}.`,
            fields: { [name]: 'Enter a valid number' },
          });
        }
        fields[name] = numeric;
      } else {
        fields[name] = String(value).trim();
      }
    }

    for (const column of metadata.columns) {
      if (column.required && (fields[column.name] == null || fields[column.name] === '')) {
        return res.status(400).json({
          error: 'validation',
          message: `Field “${column.name}” is required.`,
          fields: { [column.name]: 'Required' },
        });
      }
    }
    for (const column of metadata.columns) {
      if (!Object.prototype.hasOwnProperty.call(fields, column.name)) fields[column.name] = null;
    }

    for (const [name, allowed] of Object.entries(TYPE_VALUES[table] || {})) {
      if (fields[name] != null && !allowed.includes(fields[name])) {
        return res.status(400).json({
          error: 'validation',
          message: `Field “${name}” must be one of: ${allowed.join(', ')}.`,
          fields: { [name]: `Use ${allowed.join(' or ')}` },
        });
      }
    }

    const db = getDb();
    for (const foreignKey of metadata.foreignKeys) {
      const value = fields[foreignKey.column];
      const referenced =
        value == null ? null : await db.collection(foreignKey.table).findOne({ [foreignKey.targetColumn]: value });
      if (
        value != null &&
        (!referenced || (fields.company_id && referenced.company_id && referenced.company_id !== fields.company_id))
      ) {
        return res.status(400).json({
          error: 'validation',
          message: `The selected ${foreignKey.column.replace(/_/g, ' ')} is not available for this company.`,
          fields: { [foreignKey.column]: 'Choose a record for this company' },
        });
      }
      // An invoice must belong to a customer and a bill to a vendor.
      if (table === 'documents' && foreignKey.table === 'partners' && referenced) {
        const expected = PARTNER_FOR_DOCUMENT[fields.doc_type];
        if (expected && referenced.partner_type !== expected) {
          return res.status(400).json({
            error: 'validation',
            message: `${fields.doc_type === 'Invoice' ? 'An invoice' : 'A bill'} must be linked to a ${expected.toLowerCase()}.`,
            fields: { partner_id: `Choose a ${expected.toLowerCase()}` },
          });
        }
      }
    }

    const primaryKey = PK[table];
    if (await db.collection(table).findOne({ [primaryKey]: fields[primaryKey] })) {
      return res.status(409).json({
        error: 'validation',
        message: `A ${table.replace(/_/g, ' ').replace(/s$/, '')} with this ${primaryKey.replace(/_/g, ' ')} already exists.`,
        fields: { [primaryKey]: 'This value is already in use' },
      });
    }
    const duplicateFields = Object.fromEntries(Object.entries(fields).filter(([name]) => name !== primaryKey));
    if (await db.collection(table).findOne(duplicateFields)) {
      return res.status(409).json({
        error: 'validation',
        message: `An identical ${table.replace(/_/g, ' ').replace(/s$/, '')} record already exists.`,
      });
    }

    try {
      await db.collection(table).insertOne(fields);
    } catch (error) {
      if (error && error.code === 11000) {
        const duplicatePrimaryKey = error.keyPattern && error.keyPattern[primaryKey];
        return res.status(409).json({
          error: 'validation',
          message: duplicatePrimaryKey
            ? 'A record with this ID already exists.'
            : 'An identical record already exists.',
        });
      }
      throw error;
    }
    await logEvent(req.user, 'erp_record_created', `${table}: ${primaryKey}=${fields[primaryKey]}`);
    res.status(201).json({ record: fields });
  }),
);

router.delete(
  '/records/:table/:id',
  requireAuth,
  requireAdmin,
  ah(async (req, res) => {
    const { table, id } = req.params;
    if (!Object.prototype.hasOwnProperty.call(PK, table)) {
      return res.status(400).json({ error: 'validation', message: 'Choose a valid ERP data section.' });
    }
    if (!id) return res.status(400).json({ error: 'validation', message: 'A record ID is required.' });

    const db = getDb();
    const metadata = await getTableMetadata();
    const record = await db.collection(table).findOne({ [PK[table]]: id });
    if (!record) {
      return res.status(404).json({ error: 'not_found', message: 'ERP record not found.' });
    }
    const blocking = await findBlockingReferences(db, metadata, table, record);
    if (Object.keys(blocking).length) {
      const detail = Object.entries(blocking)
        .map(([name, count]) => `${count} ${name.replace(/_/g, ' ')}`)
        .join(', ');
      return res.status(409).json({
        error: 'in_use',
        message: `${id} can’t be deleted because it is still used by ${detail}.`,
      });
    }
    const deleted = {};
    const collected = {};
    await collectCascadeRecords(db, metadata, table, [record], collected);
    for (const childTable of cascadeDeleteOrder(table, metadata)) {
      const ids = [...(collected[childTable] || new Map()).keys()];
      if (!ids.length) continue;
      const result = await db.collection(childTable).deleteMany({ [PK[childTable]]: { $in: ids } });
      if (result.deletedCount) deleted[childTable] = result.deletedCount;
    }
    const totalDeleted = Object.values(deleted).reduce((total, count) => total + count, 0);
    const detail = Object.entries(deleted)
      .map(([name, count]) => `${name}: ${count}`)
      .join(', ');
    await logEvent(req.user, 'erp_record_deleted', `${table}: ${id}; deleted ${detail}`);
    res.json({ ok: true, deleted, totalDeleted });
  }),
);

router.post(
  '/changes',
  requireAuth,
  requireAdmin,
  ah(async (req, res) => {
    const { verb, summary, sql, deletes = {}, upserts = {} } = req.body || {};
    if (!['delete', 'update', 'insert'].includes(verb)) {
      return res.status(400).json({ error: 'validation', message: 'Unknown change type.' });
    }
    if (!deletes || typeof deletes !== 'object' || !upserts || typeof upserts !== 'object') {
      return res.status(400).json({ error: 'validation', message: 'No changes were sent.' });
    }
    const tables = [...Object.keys(deletes), ...Object.keys(upserts)];
    const bad = tables.find((t) => !Object.prototype.hasOwnProperty.call(PK, t));
    if (bad) return res.status(400).json({ error: 'validation', message: `Unknown table “${bad}”.` });
    const count = (o) => Object.values(o).reduce((n, a) => n + (Array.isArray(a) ? a.length : 0), 0);
    const ops = count(deletes) + count(upserts);
    if (!ops) return res.status(400).json({ error: 'validation', message: 'No changes were sent.' });
    if (ops > MAX_OPS)
      return res.status(413).json({ error: 'too_large', message: `A change can touch at most ${MAX_OPS} rows.` });

    // Only plain values in known columns reach MongoDB: no operators, nested objects or extra fields.
    const isPlain = (v) => v === null || ['string', 'number', 'boolean'].includes(typeof v);
    const metadata = await getTableMetadata();
    for (const [t, ids] of Object.entries(deletes)) {
      if (!Array.isArray(ids) || !ids.every((id) => isPlain(id) && id !== null)) {
        return res.status(400).json({ error: 'validation', message: `Record IDs for “${t}” must be plain values.` });
      }
    }
    for (const [t, docs] of Object.entries(upserts)) {
      const columns = new Set(metadata[t].columns.map((c) => c.name));
      if (!Array.isArray(docs))
        return res.status(400).json({ error: 'validation', message: `Rows for “${t}” must be a list.` });
      for (const d of docs) {
        if (!d || typeof d !== 'object' || Array.isArray(d)) {
          return res.status(400).json({ error: 'validation', message: `Rows for “${t}” must be objects.` });
        }
        const bad = Object.entries(d).find(([k, v]) => k !== '_id' && (!columns.has(k) || !isPlain(v)));
        if (bad) {
          return res.status(400).json({ error: 'validation', message: `Field “${bad[0]}” is not valid for ${t}.` });
        }
      }
    }

    const db = getDb();
    const result = { deleted: {}, upserted: {} };
    for (const [t, ids] of Object.entries(deletes)) {
      if (!Array.isArray(ids) || !ids.length) continue;
      const r = await db.collection(t).deleteMany({ [PK[t]]: { $in: ids } });
      result.deleted[t] = r.deletedCount;
    }
    for (const [t, docs] of Object.entries(upserts)) {
      if (!Array.isArray(docs) || !docs.length) continue;
      const writes = docs
        .filter((d) => d && d[PK[t]] != null)
        .map(({ _id, ...doc }) => ({
          replaceOne: { filter: { [PK[t]]: doc[PK[t]] }, replacement: doc, upsert: true },
        }));
      if (writes.length) {
        await db.collection(t).bulkWrite(writes);
        result.upserted[t] = writes.length;
      }
    }
    await logEvent(req.user, `db_${verb}`, `${String(summary || '')} ${String(sql || '')}`.trim());
    res.json({ ok: true, ...result });
  }),
);

module.exports = router;
module.exports.clearSnapshotCache = clearSnapshotCache;
