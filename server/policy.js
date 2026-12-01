// Workspace permissions for the User role, stored in settings/{_id:"policy"}.
const { getDb } = require('./db');

const DEFAULT_POLICY = { allowLive: true, allowUploads: true, allowAgentCreate: true };

async function getPolicy() {
  const doc = await getDb()
    .collection('settings')
    .findOne({ _id: 'policy' }, { projection: { _id: 0 } });
  return { ...DEFAULT_POLICY, ...(doc || {}) };
}

module.exports = { getPolicy, DEFAULT_POLICY };
