// Builds the Express app: JSON API under /api, the web app from /public.
const express = require('express');
const path = require('path');

function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '5mb' }));

  app.get('/api/health', (req, res) => res.json({ ok: true }));
  app.use('/api/auth', require('./routes/auth'));
  app.use('/api/users', require('./routes/users'));
  app.use('/api/data', require('./routes/data'));
  app.use('/api/admin', require('./routes/admin'));
  app.use('/api/ai', require('./routes/ai'));
  app.use('/api', (req, res) => res.status(404).json({ error: 'not_found', message: 'Unknown API route.' }));

  // SQL engine used by the browser to answer Chat questions over the snapshot.
  app.use('/vendor', express.static(path.join(__dirname, '..', 'node_modules', 'sql.js', 'dist')));
  app.use(express.static(path.join(__dirname, '..', 'public')));

  app.use((err, req, res, next) => {
    console.error(err);
    res.status(500).json({ error: 'server_error', message: 'Something went wrong on the server.' });
  });
  return app;
}

module.exports = { createApp };
