const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

// Wraps async route handlers so errors reach the Express error handler.
const ah = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

const rid = (prefix) => prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

module.exports = { EMAIL_RE, ah, rid };
