// JWT authentication and role checks.
const jwt = require('jsonwebtoken');
const { JWT_SECRET, JWT_EXPIRES_IN } = require('../config');
const { getDb } = require('../db');

function signToken(user) {
  return jwt.sign({ sub: user.id, role: user.role }, JWT_SECRET, { expiresIn: JWT_EXPIRES_IN });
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
  };
}

async function requireAuth(req, res, next) {
  try {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : null;
    if (!token) return res.status(401).json({ error: 'unauthorized', message: 'Sign in to continue.' });
    const payload = jwt.verify(token, JWT_SECRET);
    const user = await getDb().collection('users').findOne({ id: payload.sub });
    if (!user) return res.status(401).json({ error: 'unauthorized', message: 'Your account no longer exists.' });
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

module.exports = { signToken, publicUser, requireAuth, requireAdmin };
