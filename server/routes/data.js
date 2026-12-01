// /api/data – the ERP database.
//   GET  /snapshot  every signed-in user (read)
//   POST /changes   admins only: deletes/updates confirmed in Chat
const router = require('express').Router();
const { getDb } = require('../db');
const { PK } = require('../erp');
const { getSchema } = require('../seed-lib');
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
