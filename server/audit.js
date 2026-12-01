// Writes one entry to the audit_log collection.
const { getDb } = require('./db');
const { rid } = require('./util');

async function logEvent(actor, action, detail) {
  const isUser = actor && typeof actor === 'object';
  await getDb()
    .collection('audit_log')
    .insertOne({
      id: rid('l'),
      ts: Date.now(),
      actor: isUser ? actor.email : String(actor || 'unknown'),
      role: isUser ? actor.role : '-',
      action,
      detail: String(detail || '').slice(0, 2000),
    });
}

module.exports = { logEvent };
