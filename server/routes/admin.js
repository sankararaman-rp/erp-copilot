// /api/admin – audit log, user permissions and database restore (admin only).
const router = require('express').Router();
const { getDb } = require('../db');
const { requireAuth, requireAdmin } = require('../middleware/auth');
const { logEvent } = require('../audit');
const { getPolicy } = require('../policy');
const { seedErpData } = require('../seed-lib');
const { ah } = require('../util');
const { clearSnapshotCache } = require('./data');

router.use(requireAuth, requireAdmin);

router.get(
  '/audit',
  ah(async (req, res) => {
    const limit = Math.max(1, Math.min(Math.floor(Number(req.query.limit)) || 500, 2000));
    const col = getDb().collection('audit_log');
    // `total` lets the page say when it shows only the latest events of a longer log.
    const [audit, total] = await Promise.all([
      col
        .find({}, { projection: { _id: 0 } })
        .sort({ ts: -1 })
        .limit(limit)
        .toArray(),
      col.countDocuments({}),
    ]);
    res.json({ audit, total, limit });
  }),
);

router.get(
  '/policy',
  ah(async (req, res) => res.json({ policy: await getPolicy() })),
);

router.put(
  '/policy',
  ah(async (req, res) => {
    const set = {};
    for (const k of ['allowLive', 'allowUploads', 'allowAgentCreate']) {
      if (typeof (req.body || {})[k] === 'boolean') set[k] = req.body[k];
    }
    if (!Object.keys(set).length)
      return res.status(400).json({ error: 'validation', message: 'No settings were sent.' });
    await getDb().collection('settings').updateOne({ _id: 'policy' }, { $set: set }, { upsert: true });
    await logEvent(
      req.user,
      'policy_changed',
      Object.entries(set)
        .map(([k, v]) => `${k} = ${v ? 'on' : 'off'}`)
        .join(', '),
    );
    res.json({ policy: await getPolicy() });
  }),
);

// The admin console never deletes rows; this only restores the original sample data.
router.post(
  '/restore-db',
  ah(async (req, res) => {
    const counts = await seedErpData(getDb());
    // The ERP snapshot is cached in memory: drop it so the restored records are served right away.
    clearSnapshotCache();
    await logEvent(req.user, 'db_restored', 'Sample database restored');
    res.json({ ok: true, counts });
  }),
);

module.exports = router;
