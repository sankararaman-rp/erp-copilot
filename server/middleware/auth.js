// JWT authentication and role checks.
const jwt = require('jsonwebtoken');
const { JWT_SECRET, JWT_EXPIRES_IN } = require('../config');
const { getDb } = require('../db');

const ISSUER = 'erp-copilot';
const AUDIENCE = 'erp-copilot-web';

// `tv` (token version) lets the server revoke every token of a user at once: logout, password
// change, role change or suspension bump user.tokenVersion, and older tokens stop working.
function signToken(user) {
  return jwt.sign({ sub: user.id, role: user.role, tv: user.tokenVersion || 0 }, JWT_SECRET, {
    expiresIn: JWT_EXPIRES_IN,
    algorithm: 'HS256',
    issuer: ISSUER,
    audience: AUDIENCE,
  });
}

// Invalidates all existing sessions of a user.
async function revokeSessions(userId) {
  await getDb()
    .collection('users')
    .updateOne({ id: userId }, { $inc: { tokenVersion: 1 } });
}

// Never send password hashes or Mongo _id to the browser.
function publicUser(u) {
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    role: u.role,
    provider: u.provider,
    status: u.status,
    createdAt: u.createdAt || null,
    lastLogin: u.lastLogin || null,
    mustChangePassword: !!u.mustChangePassword,
  };
}

async function requireAuth(req, res, next) {
  try {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : null;
    if (!token) return res.status(401).json({ error: 'unauthorized', message: 'Sign in to continue.' });
    // Pin the algorithm so a token signed with "none" or another algorithm is never accepted.
    const payload = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'], issuer: ISSUER, audience: AUDIENCE });
    const user = await getDb().collection('users').findOne({ id: String(payload.sub) });
    if (!user) return res.status(401).json({ error: 'unauthorized', message: 'Your account no longer exists.' });
    if ((user.tokenVersion || 0) !== (payload.tv || 0)) {
      return res.status(401).json({ error: 'unauthorized', message: 'Your session has ended. Sign in again.' });
    }
    if (user.status !== 'active') {
      return res
        .status(403)
        .json({ error: 'suspended', message: 'This account is suspended. Contact your administrator.' });
    }
    req.user = user;
    next();
  } catch (e) {
    res.status(401).json({ error: 'unauthorized', message: 'Your session has expired. Sign in again.' });
  }
}

function requireAdmin(req, res, next) {
  if (!req.user || req.user.role !== 'admin') {
    return res.status(403).json({ error: 'forbidden', message: 'Only admins can do this.' });
  }
  next();
}

module.exports = { signToken, revokeSessions, publicUser, requireAuth, requireAdmin };
