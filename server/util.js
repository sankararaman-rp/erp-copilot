const crypto = require('node:crypto');

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

// Wraps async route handlers so errors reach the Express error handler.
const ah = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// Unpredictable IDs (users, audit entries…), not guessable from the time.
const rid = (prefix) => prefix + Date.now().toString(36) + crypto.randomBytes(5).toString('hex');

// bcrypt cost factor for password hashes.
const BCRYPT_ROUNDS = 12;

// Password rules shared by sign-up, admin user creation and password change.
function passwordProblem(password, { email, name } = {}) {
  const p = String(password || '');
  if (p.length < 10) return 'Use at least 10 characters';
  if (Buffer.byteLength(p, 'utf8') > 72) return 'Use at most 72 bytes';
  if (!/[a-z]/i.test(p) || !/\d/.test(p)) return 'Include at least one letter and one number';
  const low = p.toLowerCase();
  if (email && low.includes(String(email).split('@')[0].toLowerCase()))
    return 'Don’t include your email name in the password';
  if (name && name.length >= 3 && low.includes(String(name).toLowerCase())) return 'Don’t include your name';
  if (/^(.)\1+$/.test(p) || /(password|qwerty|123456|admin|welcome|letmein)/i.test(p))
    return 'This password is too easy to guess';
  return null;
}

// A random temporary password (letters and digits, always contains both).
function tempPassword() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  let out = '';
  for (const byte of crypto.randomBytes(14)) out += alphabet[byte % alphabet.length];
  return out.slice(0, 12) + crypto.randomInt(2, 10) + 'k';
}

module.exports = { EMAIL_RE, ah, rid, BCRYPT_ROUNDS, passwordProblem, tempPassword };
