// /api/data – the ERP database.
//   GET  /snapshot   admins only: the whole ERP database, for the ERP Data pages and exports
//   GET  /chat-data  every signed-in user: the same records, read-only, for answering chat questions
//   POST /records   admins only: create a validated ERP record
//   POST /changes   admins only: deletes/updates confirmed in Chat
const crypto = require('crypto');
const router = require('express').Router();
const { getDb } = require('../db');
const { PK } = require('../erp');
const { getSchema, getTableMetadata } = require('../seed-lib');
const { requireAuth, requireAdmin } = require('../middleware/auth');
const { logEvent } = require('../audit');
const { checkRecord } = require('../erp-rules');
const { ah } = require('../util');

const MAX_OPS = 10000;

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

// Both read routes send the same cached snapshot.
async function sendSnapshot(req, res) {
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
}

router.get('/snapshot', requireAuth, requireAdmin, ah(sendSnapshot));
// Users can't browse or export ERP data, but Chat answers their questions from it in the browser.
router.get('/chat-data', requireAuth, ah(sendSnapshot));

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
    const db = getDb();
    // Types, required fields, fixed lists, number ranges, dates, links, balances and duplicates.
    const checked = await checkRecord(db, table, metadata, record);
    if (checked.status) return res.status(checked.status).json(checked.body);
    const { fields } = checked;
    const primaryKey = PK[table];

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
