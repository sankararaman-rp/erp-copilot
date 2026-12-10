// Builds the Express app: JSON API under /api, the web app from /public.
const express = require('express');
const path = require('path');
const fs = require('fs');
const helmet = require('helmet');
const compression = require('compression');
const { rateLimit } = require('express-rate-limit');
const config = require('./config');

const tooMany = (req, res) =>
  res.status(429).json({ error: 'rate_limited', message: 'Too many requests. Wait a moment and try again.' });

function createApp() {
  const app = express();
  app.disable('x-powered-by');
  // Render and most hosts terminate TLS in a proxy; trust exactly one hop so req.ip is the client's.
  if (config.TRUST_PROXY) app.set('trust proxy', config.TRUST_PROXY);

  app.use(
    helmet({
      contentSecurityPolicy: {
        useDefaults: false,
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          // The UI sets CSS variables through style="" attributes; no inline <script> is allowed.
          styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
          fontSrc: ["'self'", 'https://fonts.gstatic.com'],
          imgSrc: ["'self'", 'data:', 'blob:'],
          connectSrc: ["'self'"],
          objectSrc: ["'none'"],
          baseUri: ["'self'"],
          formAction: ["'self'"],
          frameAncestors: ["'none'"],
          ...(config.IS_PROD ? { upgradeInsecureRequests: [] } : {}),
        },
      },
      // Only send HSTS where the site is served over HTTPS.
      strictTransportSecurity: config.APP_BASE_URL.startsWith('https://')
        ? { maxAge: 31536000, includeSubDomains: true }
        : false,
      referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
      crossOriginEmbedderPolicy: false, // Google Fonts are not served with CORP headers
    }),
  );
  app.use((req, res, next) => {
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
    next();
  });
  // A URL with a broken %-escape (e.g. /api/users/%E0%A4%A) can't be decoded. Answer 400 straight
  // away, before sign-in checks, routing or static files see it, instead of failing later.
  app.use((req, res, next) => {
    // Only the path: the query-string parser already tolerates bad escapes.
    const raw = String(req.originalUrl || req.url || '');
    const q = raw.indexOf('?');
    try {
      decodeURIComponent(q >= 0 ? raw.slice(0, q) : raw);
    } catch (e) {
      return res.status(400).json({ error: 'bad_request', message: 'The request URL is not valid.' });
    }
    next();
  });
  // Gzip cuts the page, the SQL engine and the data snapshot to about a quarter of their size.
  // Nova Live answers stream token by token, so they are left uncompressed.
  app.use(compression({ filter: (req, res) => !req.path.startsWith('/api/ai/') && compression.filter(req, res) }));

  // Brute-force protection for sign-in style endpoints (per IP, 15 minutes) and a general API ceiling.
  const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: config.AUTH_RATE_LIMIT,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: tooMany,
  });
  const apiLimiter = rateLimit({
    windowMs: 60 * 1000,
    limit: config.API_RATE_LIMIT,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: tooMany,
  });
  app.use('/api', apiLimiter);
  for (const p of ['/api/auth/login', '/api/auth/check-email', '/api/auth/register', '/api/auth/oauth']) {
    app.use(p, authLimiter);
  }

  // API responses carry personal and business data: never cache them.
  app.use('/api', (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  app.use(express.json({ limit: '5mb' }));

  app.get('/api/health', (req, res) => res.json({ ok: true }));
  app.use('/api/auth', require('./routes/auth'));
  app.use('/api/users', require('./routes/users'));
  app.use('/api/data', require('./routes/data'));
  app.use('/api/admin', require('./routes/admin'));
  app.use('/api/ai', require('./routes/ai'));
  app.use('/api', (req, res) => res.status(404).json({ error: 'not_found', message: 'Unknown API route.' }));

  // SQL engine used by the browser to answer Chat questions over the snapshot.
  // It only changes when the sql.js package is upgraded, so browsers may keep it for a day.
  app.use(
    '/vendor',
    express.static(path.join(__dirname, '..', 'node_modules', 'sql.js', 'dist'), { index: false, maxAge: '1d' }),
  );
  // The page links its script and styles as /js/app.js?v=<last change>. Browsers keep a versioned file
  // (no request at all on reload) until a deploy changes it, which changes the link.
  const PUB = path.join(__dirname, '..', 'public');
  const ASSETS = ['/js/app.js', '/css/styles.css', '/css/nova.css'];
  const assetVersion = (p) => {
    try {
      return Math.floor(fs.statSync(path.join(PUB, p)).mtimeMs).toString(36);
    } catch (e) {
      return '0';
    }
  };
  app.get(['/', '/index.html'], (req, res, next) => {
    fs.readFile(path.join(PUB, 'index.html'), 'utf8', (err, html) => {
      if (err) return next(err);
      ASSETS.forEach((a) => {
        html = html.split('"' + a + '"').join('"' + a + '?v=' + assetVersion(a) + '"');
      });
      res.setHeader('Cache-Control', 'no-cache');
      res.type('html').send(html);
    });
  });
  app.use(
    express.static(PUB, {
      cacheControl: false,
      setHeaders: (res) => {
        const versioned = res.req && res.req.query && res.req.query.v && ASSETS.includes(res.req.path);
        res.setHeader('Cache-Control', versioned ? 'public, max-age=31536000, immutable' : 'no-cache');
      },
    }),
  );

  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    // Malformed or oversized request bodies are client errors, not server faults.
    if (err && err.type === 'entity.parse.failed') {
      return res.status(400).json({ error: 'bad_json', message: 'The request body is not valid JSON.' });
    }
    if (err && err.type === 'entity.too.large') {
      return res.status(413).json({ error: 'too_large', message: 'The request is too large.' });
    }
    // Other client errors Express flags itself (e.g. a route parameter that can't be decoded).
    const status = Number(err && (err.status || err.statusCode));
    if (status >= 400 && status < 500) {
      return res.status(status).json({ error: 'bad_request', message: 'The request is not valid.' });
    }
    console.error(err);
    res.status(500).json({ error: 'server_error', message: 'Something went wrong on the server.' });
  });
  return app;
}

module.exports = { createApp };
