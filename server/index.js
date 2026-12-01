// Entry point: connect to MongoDB, seed if empty, start the web server.
const { PORT } = require('./config');
const { connect } = require('./db');
const { ensureSeed } = require('./seed-lib');
const { createApp } = require('./app');

(async () => {
  try {
    const db = await connect();
    await ensureSeed(db);
    createApp().listen(PORT, () => console.log(`ERP Consultant Copilot is running at http://localhost:${PORT}`));
  } catch (e) {
    console.error('Startup failed:', e.message);
    console.error('Check MONGODB_URI in your .env file and that MongoDB is reachable.');
    process.exit(1);
  }
})();
