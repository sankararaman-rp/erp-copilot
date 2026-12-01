// MongoDB connection. getDb() returns the connected database everywhere else.
const { MongoClient } = require('mongodb');
const { MONGODB_URI, MONGODB_DB } = require('./config');

let client = null;
let db = null;

async function connect() {
  client = new MongoClient(MONGODB_URI);
  await client.connect();
  db = client.db(MONGODB_DB);
  console.log(`[db] Connected to MongoDB database "${MONGODB_DB}"`);
  return db;
}

function getDb() {
  if (!db) throw new Error('Database is not connected');
  return db;
}

// Used by tests to inject a database.
function setDb(testDb) {
  db = testDb;
}

async function close() {
  if (client) await client.close();
}

module.exports = { connect, getDb, setDb, close };
