// /api/auth – sign-in, simulated SSO, current user and client events.
const router = require('express').Router();
const bcrypt = require('bcryptjs');
const { getDb } = require('../db');
const { DEMO_SSO, ALLOW_SIGNUP } = require('../config');
const { requireAuth, publicUser, signToken } = require('../middleware/auth');
const { logEvent } = require('../audit');
const { getPolicy } = require('../policy');
const { ah, EMAIL_RE, rid } = require('../util');

const MAX_ATTEMPTS = 5;
const LOCK_MS = 30 * 1000;
const attempts = new Map(); // email -> { count, lockUntil } (in memory; resets on restart)

const users = () => getDb().collection('users');
const normEmail = (e) =>
  String(e || '')
    .trim()
    .toLowerCase();

async function loginResponse(user, via) {
  await users().updateOne({ id: user.id }, { $set: { lastLogin: Date.now() } });
  await logEvent(user, 'login', `Signed in with ${via}`);
  return { token: signToken(user), user: publicUser({ ...user, lastLogin: Date.now() }), policy: await getPolicy() };
}

// Step 1 of email sign-in: tells the page which sign-in method the account uses.
router.post(
  '/check-email',
  ah(async (req, res) => {
    const email = normEmail(req.body && req.body.email);
    if (!EMAIL_RE.test(email))
      return res.status(400).json({ error: 'validation', message: 'Enter a valid email address.' });
    const u = await users().findOne({ email });
    res.json(u ? { exists: true, email: u.email, name: u.name, provider: u.provider } : { exists: false });
  }),
);

router.post(
  '/login',
  ah(async (req, res) => {
    const email = normEmail(req.body && req.body.email);
    const password = String((req.body && req.body.password) || '');
    if (!EMAIL_RE.test(email) || !password) {
      return res.status(400).json({ error: 'validation', message: 'Email and password are required.' });
    }
    const a = attempts.get(email) || { count: 0, lockUntil: 0 };
    if (a.lockUntil > Date.now()) {
      return res
        .status(423)
        .json({
          error: 'locked',
          message: 'Too many failed attempts.',
          retryAfter: Math.ceil((a.lockUntil - Date.now()) / 1000),
        });
    }
    const user = await users().findOne({ email });
    const ok =
      user && user.provider === 'email' && user.passwordHash && (await bcrypt.compare(password, user.passwordHash));
    if (!ok) {
      a.count += 1;
      await logEvent(email, 'login_failed', 'Incorrect email or password');
      if (a.count >= MAX_ATTEMPTS) {
        attempts.set(email, { count: 0, lockUntil: Date.now() + LOCK_MS });
        return res
          .status(423)
          .json({ error: 'locked', message: 'Too many failed attempts.', retryAfter: LOCK_MS / 1000 });
      }
      attempts.set(email, a);
      return res
        .status(401)
        .json({ error: 'invalid_credentials', message: 'Incorrect password.', remaining: MAX_ATTEMPTS - a.count });
    }
    attempts.delete(email);
    if (user.status !== 'active') {
      await logEvent(user, 'login_blocked', `${user.email} via Email`);
      return res
        .status(403)
        .json({ error: 'suspended', message: 'This account is suspended. Contact your administrator.' });
    }
    res.json(await loginResponse(user, 'Email'));
  }),
);

// Self-service sign-up. New accounts always get the "user" role; only an admin can change it.
router.post(
  '/register',
  ah(async (req, res) => {
    if (!ALLOW_SIGNUP) {
      return res
        .status(403)
        .json({ error: 'signup_disabled', message: 'Sign-up is turned off. Ask an admin to create your account.' });
    }
    const b = req.body || {};
    const name = String(b.name || '').trim();
    const email = normEmail(b.email);
    const password = String(b.password || '');

    const fields = {};
    if (!name) fields.name = 'Full name is required';
    else if (name.length < 2 || name.length > 60) fields.name = 'Name must be 2 to 60 characters';
    if (!email) fields.email = 'Email is required';
    else if (!EMAIL_RE.test(email)) fields.email = 'Enter a valid email address';
    else if (await users().findOne({ email })) fields.email = 'An account with this email already exists. Sign in instead.';
    if (!password) fields.password = 'Password is required';
    else if (password.length < 8 || !/[a-z]/i.test(password) || !/\d/.test(password)) {
      fields.password = 'Use at least 8 characters with a letter and a number';
    }
    if (Object.keys(fields).length) {
      return res.status(400).json({ error: 'validation', message: 'Check the highlighted fields.', fields });
    }

    const user = {
      id: rid('u'),
      name,
      email,
      role: 'user', // never taken from the request, so nobody can sign themselves up as admin
      provider: 'email',
      status: 'active',
      passwordHash: await bcrypt.hash(password, 10),
      createdAt: Date.now(),
      lastLogin: null,
    };
    try {
      await users().insertOne(user);
    } catch (e) {
      if (e && e.code === 11000) {
        return res.status(400).json({
          error: 'validation',
          message: 'Check the highlighted fields.',
          fields: { email: 'An account with this email already exists. Sign in instead.' },
        });
      }
      throw e;
    }
    await logEvent(user, 'user_registered', `${email} created an account`);
    res.status(201).json(await loginResponse(user, 'Email'));
  }),
);
// Simulated Google/Apple sign-in. Replace with real OAuth before production (see README).
router.get(
  '/sso-accounts',
  ah(async (req, res) => {
    if (!DEMO_SSO) return res.status(404).json({ error: 'sso_disabled', message: 'Simulated sign-in is turned off.' });
    const provider = String(req.query.provider || '');
    const list = await users().find({ provider }).toArray();
    res.json({ accounts: list.map((u) => ({ id: u.id, name: u.name, email: u.email })) });
  }),
);

router.post(
  '/sso',
  ah(async (req, res) => {
    if (!DEMO_SSO) return res.status(404).json({ error: 'sso_disabled', message: 'Simulated sign-in is turned off.' });
    const provider = String((req.body && req.body.provider) || '');
    const email = normEmail(req.body && req.body.email);
    const label = provider === 'apple' ? 'Apple' : 'Google';
    if (!EMAIL_RE.test(email))
      return res.status(400).json({ error: 'validation', message: 'Enter a valid email address.' });
    const user = await users().findOne({ email });
    if (!user || user.provider !== provider) {
      return res
        .status(404)
        .json({ error: 'not_linked', message: `No ${label} account is linked to this email in this workspace.` });
    }
    if (user.status !== 'active') {
      await logEvent(user, 'login_blocked', `${user.email} via ${label}`);
      return res
        .status(403)
        .json({ error: 'suspended', message: 'This account is suspended. Contact your administrator.' });
    }
    res.json(await loginResponse(user, label));
  }),
);

router.get(
  '/me',
  requireAuth,
  ah(async (req, res) => {
    res.json({ user: publicUser(req.user), policy: await getPolicy() });
  }),
);

// Events the browser reports (everything else is logged by the server itself).
router.post(
  '/event',
  requireAuth,
  ah(async (req, res) => {
    const action = String((req.body && req.body.action) || '');
    if (!['logout', 'agent_deleted'].includes(action))
      return res.status(400).json({ error: 'validation', message: 'Unknown event.' });
    await logEvent(req.user, action, req.body.detail);
    res.json({ ok: true });
  }),
);

module.exports = router;
