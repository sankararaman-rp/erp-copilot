// /api/users – user management (admin only).
const router = require('express').Router();
const bcrypt = require('bcryptjs');
const { getDb } = require('../db');
const { requireAuth, requireAdmin, publicUser } = require('../middleware/auth');
const { logEvent } = require('../audit');
const { ah, EMAIL_RE, rid, BCRYPT_ROUNDS, passwordProblem, tempPassword } = require('../util');
const { rateLimit } = require('express-rate-limit');
const { USER_WRITE_RATE_LIMIT } = require('../config');

router.use(requireAuth, requireAdmin);
const users = () => getDb().collection('users');
const fail = (res, fields) =>
  res.status(400).json({ error: 'validation', message: 'Check the highlighted fields.', fields });
const activeAdmins = () => users().countDocuments({ role: 'admin', status: 'active' });
const ROLES = ['admin', 'user'];

// Create user and reset password each hash a password; cap them per admin so a burst can't take the server down.
const userWriteLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: USER_WRITE_RATE_LIMIT,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => 'user-write:' + req.user.id,
  handler: (req, res) =>
    res.status(429).json({ error: 'rate_limited', message: 'Too many requests. Wait a minute and try again.' }),
});

router.get(
  '/',
  ah(async (req, res) => {
    // Only the fields the list shows: password hashes and OAuth IDs never leave the database here.
    const list = await users()
      .find(
        {},
        {
          projection: {
            _id: 0,
            id: 1,
            name: 1,
            email: 1,
            role: 1,
            provider: 1,
            status: 1,
            createdAt: 1,
            lastLogin: 1,
            mustChangePassword: 1,
            chatCount: 1,
          },
        },
      )
      .toArray();
    list.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
    // chats: the number each user's browser last reported (chats are stored in the browser).
    res.json({ users: list.map((u) => ({ ...publicUser(u), chats: Number(u.chatCount) || 0 })) });
  }),
);

router.post(
  '/',
  userWriteLimiter,
  ah(async (req, res) => {
    const b = req.body || {};
    const v = {
      name: String(b.name || '').trim(),
      email: String(b.email || '')
        .trim()
        .toLowerCase(),
      role: b.role === undefined || b.role === null || b.role === '' ? 'user' : b.role,
      password: String(b.password || ''),
    };
    const f = {};
    if (!ROLES.includes(v.role)) f.role = 'Choose Admin or User';
    if (!v.name) f.name = 'Full name is required';
    else if (v.name.length < 2 || v.name.length > 60) f.name = 'Name must be 2 to 60 characters';
    if (!v.email) f.email = 'Email is required';
    else if (!EMAIL_RE.test(v.email)) f.email = 'Enter a valid email address';
    else if (await users().findOne({ email: v.email })) f.email = 'A user with this email already exists';
    if (!v.password) f.password = 'Password is required for email sign-in';
    else {
      const weak = passwordProblem(v.password, { email: v.email, name: v.name });
      if (weak) f.password = weak;
    }
    if (Object.keys(f).length) return fail(res, f);
    const doc = {
      id: rid('u'),
      name: v.name,
      email: v.email,
      role: v.role,
      provider: 'email',
      status: 'active',
      passwordHash: await bcrypt.hash(v.password, BCRYPT_ROUNDS),
      createdAt: Date.now(),
      lastLogin: null,
    };
    await users().insertOne(doc);
    await logEvent(req.user, 'user_created', `${doc.email} (${doc.role})`);
    res.status(201).json({ user: publicUser(doc) });
  }),
);

router.patch(
  '/:id',
  ah(async (req, res) => {
    const u = await users().findOne({ id: req.params.id });
    if (!u) return res.status(404).json({ error: 'not_found', message: 'User not found.' });
    const b = req.body || {};
    const set = {};
    const self = u.id === req.user.id;
    // Only fields that actually change are written, so saving an unchanged form writes nothing.
    if (b.name !== undefined) {
      const name = String(b.name).trim();
      if (name.length < 2 || name.length > 60) return fail(res, { name: 'Name must be 2 to 60 characters' });
      if (name !== u.name) set.name = name;
    }
    if (b.email !== undefined) {
      const email = String(b.email || '')
        .trim()
        .toLowerCase();
      if (email !== u.email) {
        if (!email) return fail(res, { email: 'Email is required' });
        if (!EMAIL_RE.test(email)) return fail(res, { email: 'Enter a valid email address' });
        if (await users().findOne({ email })) return fail(res, { email: 'A user with this email already exists' });
        set.email = email;
      }
    }
    if (b.role !== undefined && b.role !== u.role) {
      if (!ROLES.includes(b.role)) return fail(res, { role: 'Choose Admin or User' });
      if (u.role === 'admin') {
        if (self) return fail(res, { role: 'You can’t remove your own admin role' });
        if ((await users().countDocuments({ role: 'admin' })) <= 1)
          return fail(res, { role: 'You can’t remove the last admin' });
      }
      set.role = b.role;
    }
    if (b.status !== undefined && b.status !== u.status) {
      if (!['active', 'suspended'].includes(b.status))
        return res.status(400).json({ error: 'validation', message: 'Unknown status.' });
      if (self) return res.status(400).json({ error: 'validation', message: 'You can’t suspend yourself.' });
      if (b.status === 'suspended' && u.role === 'admin' && (await activeAdmins()) <= 1) {
        return res.status(400).json({ error: 'validation', message: 'You can’t suspend the last active admin.' });
      }
      set.status = b.status;
    }
    const out = (doc) => ({ ...publicUser(doc), chats: Number(doc.chatCount) || 0 });
    if (!Object.keys(set).length) return res.json({ user: out(u), changed: false });
    // A role change or suspension also ends the user's open sessions.
    const update = set.role || set.status ? { $set: set, $inc: { tokenVersion: 1 } } : { $set: set };
    try {
      await users().updateOne({ id: u.id }, update);
    } catch (e) {
      if (e && e.code === 11000) return fail(res, { email: 'A user with this email already exists' });
      throw e;
    }
    if (set.role) await logEvent(req.user, 'role_changed', `${u.email} → ${set.role}`);
    if (set.status) await logEvent(req.user, set.status === 'active' ? 'user_activated' : 'user_suspended', u.email);
    if (set.email) await logEvent(req.user, 'user_updated', `${u.email} → ${set.email}`);
    else if (set.name && !set.role && !set.status) await logEvent(req.user, 'user_updated', u.email);
    res.json({ user: out({ ...u, ...set }), changed: true });
  }),
);

router.post(
  '/:id/reset-password',
  userWriteLimiter,
  ah(async (req, res) => {
    const u = await users().findOne({ id: req.params.id });
    if (!u) return res.status(404).json({ error: 'not_found', message: 'User not found.' });
    if (!u.passwordHash)
      return res.status(400).json({ error: 'validation', message: 'This user has no password set.' });
    // A fresh random password per reset (never a shared, guessable one); old sessions stop working.
    const temporary = tempPassword();
    await users().updateOne(
      { id: u.id },
      {
        $set: { passwordHash: await bcrypt.hash(temporary, BCRYPT_ROUNDS) },
        $inc: { tokenVersion: 1 },
      },
    );
    await logEvent(req.user, 'password_reset', u.email);
    res.json({ ok: true, temporaryPassword: temporary });
  }),
);

router.delete(
  '/:id',
  ah(async (req, res) => {
    const u = await users().findOne({ id: req.params.id });
    if (!u) return res.status(404).json({ error: 'not_found', message: 'User not found.' });
    if (u.id === req.user.id)
      return res.status(400).json({ error: 'validation', message: 'You can’t delete your own account.' });
    if (u.role === 'admin' && (await users().countDocuments({ role: 'admin' })) <= 1) {
      return res.status(400).json({ error: 'validation', message: 'You can’t delete the last admin.' });
    }
    await users().deleteOne({ id: u.id });
    await logEvent(req.user, 'user_deleted', u.email);
    res.json({ ok: true });
  }),
);

module.exports = router;
