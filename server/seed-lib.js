// Loads the sample ERP data (data/erp_copilot_mysql.sql) and demo users into MongoDB.
const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');
const bcrypt = require('bcryptjs');
const { PK } = require('./erp');
const { DEFAULT_POLICY } = require('./policy');

const SQL_FILE = path.join(__dirname, '..', 'data', 'erp_copilot_mysql.sql');

// CREATE TABLE statements, sent to the browser so it can build its query engine.
let schemaCache = null;
let tableMetadataPromise = null;
function getSchema() {
  if (!schemaCache) {
    const text = fs.readFileSync(SQL_FILE, 'utf8');
    schemaCache = (text.match(/CREATE TABLE[\s\S]*?\);/g) || []).join('\n');
  }
  return schemaCache;
}

async function getTableMetadata() {
  if (!tableMetadataPromise) {
    tableMetadataPromise = (async () => {
      const SQL = await initSqlJs();
      const sqlite = new SQL.Database();
      sqlite.exec(getSchema());
      const metadata = {};
      for (const table of Object.keys(PK)) {
        const info = sqlite.exec(`PRAGMA table_info(${table})`)[0];
        const foreignKeys = sqlite.exec(`PRAGMA foreign_key_list(${table})`)[0];
        metadata[table] = {
          columns: (info ? info.values : []).map((row) => ({
            name: row[1],
            type: row[2],
            required: row[3] === 1 || row[5] === 1,
            primaryKey: row[5] === 1,
          })),
          foreignKeys: (foreignKeys ? foreignKeys.values : []).map((row) => ({
            table: row[2],
            column: row[3],
            targetColumn: row[4],
            onDelete: row[6],
          })),
        };
      }
      sqlite.close();
      return metadata;
    })();
  }
  return tableMetadataPromise;
}

// Runs the SQL script in an in-memory SQLite database and returns rows per table.
async function readSqlData() {
  const SQL = await initSqlJs();
  const sqlite = new SQL.Database();
  const script = fs.readFileSync(SQL_FILE, 'utf8').replace(/^(CREATE DATABASE|USE |SET ).*$/gm, '');
  sqlite.exec(script);
  const out = {};
  for (const table of Object.keys(PK)) {
    const res = sqlite.exec(`SELECT * FROM ${table}`)[0];
    out[table] = res ? res.values.map((row) => Object.fromEntries(res.columns.map((c, i) => [c, row[i]]))) : [];
  }
  sqlite.close();
  return out;
}

async function ensureCollectionIndexes(collection, table, columns) {
  const primaryKey = PK[table];
  await collection.createIndex({ [primaryKey]: 1 }, { unique: true });
  const uniqueFields = Object.fromEntries(
    columns.filter((column) => column.name !== primaryKey).map((column) => [column.name, 1]),
  );
  if (Object.keys(uniqueFields).length) await collection.createIndex(uniqueFields, { unique: true });
  if (table !== 'companies' && table !== 'fx_rates') await collection.createIndex({ company_id: 1 });
}

async function seedErpData(db) {
  const data = await readSqlData();
  const metadata = await getTableMetadata();
  const counts = {};
  for (const [table, docs] of Object.entries(data)) {
    const col = db.collection(table);
    await col.deleteMany({});
    if (docs.length) await col.insertMany(docs);
    await ensureCollectionIndexes(col, table, metadata[table].columns);
    counts[table] = docs.length;
  }
  return counts;
}

async function ensureErpIndexes(db) {
  const metadata = await getTableMetadata();
  for (const table of Object.keys(PK)) {
    await ensureCollectionIndexes(db.collection(table), table, metadata[table].columns);
  }
}

// IDs match the browser's sample chats and agents (u-admin owns the sample agents).
const DEMO_USERS = [
  {
    id: 'u-admin',
    name: 'Aisha Admin',
    email: 'admin@demo.com',
    password: 'Admin@123',
    role: 'admin',
    provider: 'email',
    status: 'active',
  },
  {
    id: 'u-user',
    name: 'Demo Consultant',
    email: 'consultant@demo.com',
    password: 'Test@123',
    role: 'user',
    provider: 'email',
    status: 'active',
  },
  {
    id: 'u-google',
    name: 'Priya Sharma',
    email: 'priya.sharma@gmail.com',
    password: null,
    role: 'user',
    provider: 'google',
    status: 'active',
  },
  {
    id: 'u-apple',
    name: 'Rahul Iyer',
    email: 'rahul.iyer@icloud.com',
    password: null,
    role: 'user',
    provider: 'apple',
    status: 'active',
  },
  {
    id: 'u-suspended',
    name: 'Sam Suspended',
    email: 'suspended@demo.com',
    password: 'Test@123',
    role: 'user',
    provider: 'email',
    status: 'suspended',
  },
];

async function seedUsers(db, { reset = false } = {}) {
  const col = db.collection('users');
  if (reset) await col.deleteMany({});
  if ((await col.countDocuments({})) > 0) return 0;
  const docs = [];
  for (const { password, ...u } of DEMO_USERS) {
    docs.push({
      ...u,
      passwordHash: password ? await bcrypt.hash(password, 10) : null,
      createdAt: Date.now(),
      lastLogin: null,
    });
  }
  await col.insertMany(docs);
  await col.createIndex({ email: 1 }, { unique: true });
  await col.createIndex({ id: 1 }, { unique: true });
  return docs.length;
}

async function seedPolicy(db, { reset = false } = {}) {
  if (reset) await db.collection('settings').deleteOne({ _id: 'policy' });
  await db.collection('settings').updateOne({ _id: 'policy' }, { $setOnInsert: DEFAULT_POLICY }, { upsert: true });
}

// Called on server start: seeds only what is missing.
async function ensureSeed(db) {
  if ((await db.collection('companies').countDocuments({})) === 0) {
    console.log('[seed] Loading sample ERP data…');
    console.log('[seed]', await seedErpData(db));
  }
  await ensureErpIndexes(db);
  const n = await seedUsers(db);
  if (n) console.log(`[seed] Created ${n} demo users`);
  await seedPolicy(db);
}

module.exports = {
  getSchema,
  getTableMetadata,
  readSqlData,
  seedErpData,
  ensureErpIndexes,
  seedUsers,
  seedPolicy,
  ensureSeed,
  DEMO_USERS,
};
