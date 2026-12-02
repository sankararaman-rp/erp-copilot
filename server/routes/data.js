// /api/data – the ERP database.
//   GET  /snapshot  every signed-in user (read)
//   POST /records   admins only: create a validated ERP record
//   POST /changes   admins only: deletes/updates confirmed in Chat
const router = require('express').Router();
const { getDb } = require('../db');
const { PK } = require('../erp');
const { getSchema, getTableMetadata } = require('../seed-lib');
const { requireAuth, requireAdmin } = require('../middleware/auth');
const { logEvent } = require('../audit');
const { ah } = require('../util');

const MAX_OPS = 10000;

router.get(
  '/snapshot',
  requireAuth,
  ah(async (req, res) => {
    const db = getDb();
    const tables = {};
    for (const t of Object.keys(PK)) {
      tables[t] = await db
        .collection(t)
        .find({}, { projection: { _id: 0 } })
        .toArray();
    }
    res.json({ schema: getSchema(), tables });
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
    }

    const primaryKey = PK[table];
    if (await db.collection(table).findOne({ [primaryKey]: fields[primaryKey] })) {
      return res.status(409).json({
        error: 'validation',
        message: `A ${table.replace(/_/g, ' ').replace(/s$/, '')} with this ${primaryKey.replace(/_/g, ' ')} already exists.`,
        fields: { [primaryKey]: 'This value is already in use' },
      });
    }

    try {
      await db.collection(table).insertOne(fields);
    } catch (error) {
      if (error && error.code === 11000) {
        return res.status(409).json({ error: 'validation', message: 'A record with this ID already exists.' });
      }
      throw error;
    }
    await logEvent(req.user, 'erp_record_created', `${table}: ${primaryKey}=${fields[primaryKey]}`);
    res.status(201).json({ record: fields });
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
    const tables = [...Object.keys(deletes), ...Object.keys(upserts)];
    const bad = tables.find((t) => !PK[t]);
    if (bad) return res.status(400).json({ error: 'validation', message: `Unknown table “${bad}”.` });
    const count = (o) => Object.values(o).reduce((n, a) => n + (Array.isArray(a) ? a.length : 0), 0);
    const ops = count(deletes) + count(upserts);
    if (!ops) return res.status(400).json({ error: 'validation', message: 'No changes were sent.' });
    if (ops > MAX_OPS)
      return res.status(413).json({ error: 'too_large', message: `A change can touch at most ${MAX_OPS} rows.` });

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
    await logEvent(req.user, `db_${verb}`, `${summary || ''} ${sql || ''}`.trim());
    res.json({ ok: true, ...result });
  }),
);

module.exports = router;
