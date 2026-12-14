// /api/auth – sign-in, simulated SSO, current user and client events.
const express = require('express');
const crypto = require('node:crypto');
const router = express.Router();
const bcrypt = require('bcryptjs');
const { getDb } = require('../db');
const config = require('../config');
const { ALLOW_SIGNUP } = config;
const { requireAuth, publicUser, signToken, revokeSessions } = require('../middleware/auth');
const { logEvent } = require('../audit');
const { getPolicy } = require('../policy');
const { ah, EMAIL_RE, rid, BCRYPT_ROUNDS, passwordProblem } = require('../util');

const MAX_ATTEMPTS = 5;
const LOCK_MS = 30 * 1000;
const ATTEMPT_TTL = 15 * 60 * 1000;
// Compared against when the email has no password, so a reply takes as long whether or not the account exists.
const DUMMY_HASH = bcrypt.hashSync(crypto.randomBytes(16).toString('hex'), BCRYPT_ROUNDS);
const OAUTH_COOKIE = 'erp_oauth_ticket';
const OAUTH_STATE_TTL = 10 * 60 * 1000;
const OAUTH_TICKET_TTL = 5 * 60 * 1000;
const attempts = new Map(); // email -> { count, lockUntil, ts } (in memory; resets on restart)

// Forget old entries so random emails can't grow the map without bound.
function pruneAttempts() {
  if (attempts.size < 1000) return;
  const now = Date.now();
  for (const [email, a] of attempts) if (a.lockUntil <= now && now - a.ts > ATTEMPT_TTL) attempts.delete(email);
}

const users = () => getDb().collection('users');
const oauthStates = () => getDb().collection('auth_oauth_states');
const oauthTickets = () => getDb().collection('auth_oauth_tickets');
const normEmail = (e) =>
  String(e || '')
    .trim()
    .toLowerCase();

let oauthIndexesPromise;
let josePromise;
let googleJwks;
let appleJwks;

const getJose = () => (josePromise ||= import('jose'));

function getOAuthProvider(provider) {
  if (provider === 'google') {
    return {
      clientId: config.GOOGLE_CLIENT_ID,
      clientSecret: config.GOOGLE_CLIENT_SECRET,
      authorizeUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
      tokenUrl: 'https://oauth2.googleapis.com/token',
      redirectUri: new URL('/api/auth/oauth/google/callback', config.APP_BASE_URL).toString(),
      jwksUrl: 'https://www.googleapis.com/oauth2/v3/certs',
      issuer: ['https://accounts.google.com', 'accounts.google.com'],
      subjectField: 'googleSub',
    };
  }
  if (provider === 'apple') {
    return {
      clientId: config.APPLE_CLIENT_ID,
      teamId: config.APPLE_TEAM_ID,
      keyId: config.APPLE_KEY_ID,
      privateKey: config.APPLE_PRIVATE_KEY,
      authorizeUrl: 'https://appleid.apple.com/auth/authorize',
      tokenUrl: 'https://appleid.apple.com/auth/token',
      redirectUri: new URL('/api/auth/oauth/apple/callback', config.APP_BASE_URL).toString(),
      jwksUrl: 'https://appleid.apple.com/auth/keys',
      issuer: 'https://appleid.apple.com',
      subjectField: 'appleSub',
    };
  }
  return null;
}

async function ensureOAuthIndexes() {
  if (!oauthIndexesPromise) {
    oauthIndexesPromise = (async () => {
      await oauthStates().createIndex({ state: 1 }, { unique: true });
      await oauthStates().createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
      await oauthTickets().createIndex({ ticket: 1 }, { unique: true });
      await oauthTickets().createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
      await users().createIndex({ googleSub: 1 }, { unique: true, sparse: true });
      await users().createIndex({ appleSub: 1 }, { unique: true, sparse: true });
    })();
  }
  await oauthIndexesPromise;
}

function oauthCookieValue(req) {
  const prefix = OAUTH_COOKIE + '=';
  const value = String(req.headers.cookie || '')
    .split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(prefix));
  if (!value) return '';
  try {
    return decodeURIComponent(value.slice(prefix.length));
  } catch {
    return '';
  }
}

function setOAuthCookie(res, ticket) {
  const secure = config.APP_BASE_URL.startsWith('https://') ? '; Secure' : '';
  res.setHeader(
    'Set-Cookie',
    `${OAUTH_COOKIE}=${encodeURIComponent(ticket)}; Path=/api/auth/oauth; Max-Age=300; HttpOnly; SameSite=Lax${secure}`,
  );
}

function clearOAuthCookie(res) {
  const secure = config.APP_BASE_URL.startsWith('https://') ? '; Secure' : '';
  res.setHeader('Set-Cookie', `${OAUTH_COOKIE}=; Path=/api/auth/oauth; Max-Age=0; HttpOnly; SameSite=Lax${secure}`);
}

function redirectOAuthError(res, error) {
  const url = new URL('/', config.APP_BASE_URL);
  url.searchParams.set('oauth_error', error);
  res.redirect(url.toString());
}

function requireOAuthOrigin(req, res, next) {
  const origin = req.get('origin');
  if (origin && origin !== new URL(config.APP_BASE_URL).origin) {
    return res.status(403).json({ error: 'forbidden', message: 'OAuth request origin is not allowed.' });
  }
  next();
}

async function appleClientSecret(provider) {
  const { SignJWT, importPKCS8 } = await getJose();
  const key = await importPKCS8(provider.privateKey.replace(/\\n/g, '\n'), 'ES256');
  return new SignJWT({})
    .setProtectedHeader({ alg: 'ES256', kid: provider.keyId })
    .setIssuer(provider.teamId)
    .setSubject(provider.clientId)
    .setAudience('https://appleid.apple.com')
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(key);
}

async function exchangeOAuthCode(providerName, provider, code, codeVerifier) {
  const fields = {
    grant_type: 'authorization_code',
    code,
    client_id: provider.clientId,
    redirect_uri: provider.redirectUri,
    code_verifier: codeVerifier,
  };
  fields.client_secret = providerName === 'apple' ? await appleClientSecret(provider) : provider.clientSecret;
  const response = await fetch(provider.tokenUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(fields),
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw new Error('OAuth token exchange failed.');
  const tokens = await response.json();
  if (!tokens.id_token) throw new Error('OAuth provider returned no identity token.');
  return tokens.id_token;
}

function appleDisplayName(value) {
  if (!value) return '';
  let user = value;
  if (typeof value === 'string') {
    try {
      user = JSON.parse(value);
    } catch {
      return '';
    }
  }
  const name = user && user.name;
  return name ? [name.firstName, name.lastName].filter(Boolean).join(' ').trim() : '';
}

async function verifyOAuthIdentity(providerName, provider, idToken, expectedNonce, appleUser) {
  const { createRemoteJWKSet, jwtVerify } = await getJose();
  let jwks;
  if (providerName === 'google') {
    googleJwks ||= createRemoteJWKSet(new URL(provider.jwksUrl));
    jwks = googleJwks;
  } else {
    appleJwks ||= createRemoteJWKSet(new URL(provider.jwksUrl));
    jwks = appleJwks;
  }
  const { payload } = await jwtVerify(idToken, jwks, {
    issuer: provider.issuer,
    audience: provider.clientId,
  });
  if (payload.nonce !== expectedNonce || !payload.sub) throw new Error('OAuth identity validation failed.');
  const email = normEmail(payload.email);
  const emailVerified = payload.email_verified === true || payload.email_verified === 'true';
  if (email && !emailVerified) throw new Error('The provider did not verify this email address.');
  return {
    sub: payload.sub,
    email,
    emailVerified,
    name: String(payload.name || appleDisplayName(appleUser) || '').trim(),
  };
}

async function createOAuthTicket(res, values) {
  await ensureOAuthIndexes();
  const ticket = crypto.randomBytes(32).toString('base64url');
  await oauthTickets().insertOne({
    ticket,
    ...values,
    createdAt: new Date(),
    expiresAt: new Date(Date.now() + OAUTH_TICKET_TTL),
  });
  setOAuthCookie(res, ticket);
}

async function findOrLinkProviderUser(providerName, provider, identity) {
  let user = await users().findOne({ [provider.subjectField]: identity.sub });
  if (user) {
    if (!identity.email) identity.email = user.email;
    return user;
  }
  if (!identity.email || !identity.emailVerified) throw new Error('The provider did not return a verified email.');

  user = await users().findOne({ email: identity.email });
  if (!user) return null;
  if (user.status !== 'active') {
    const error = new Error('This account is suspended.');
    error.code = 'oauth_suspended';
    throw error;
  }
  if (user[provider.subjectField] && user[provider.subjectField] !== identity.sub) {
    throw new Error('This email is already linked to a different provider account.');
  }
  if (!user.passwordHash) return user;

  await users().updateOne({ id: user.id }, { $set: { [provider.subjectField]: identity.sub } });
  await logEvent(user, 'oauth_linked', `${providerName} account linked`);
  return { ...user, [provider.subjectField]: identity.sub };
}

async function handleOAuthIdentity(providerName, provider, identity, res) {
  const user = await findOrLinkProviderUser(providerName, provider, identity);
  if (!user) {
    await createOAuthTicket(res, {
      type: 'signup',
      provider: providerName,
      subject: identity.sub,
      email: identity.email,
      name: identity.name || identity.email.split('@')[0],
    });
    return;
  }
  if (user.status !== 'active') {
    const error = new Error('This account is suspended.');
    error.code = 'oauth_suspended';
    throw error;
  }
  if (!user.passwordHash) {
    await createOAuthTicket(res, {
      type: 'signup',
      provider: providerName,
      subject: identity.sub,
      email: identity.email || user.email,
      name: identity.name || user.name,
      userId: user.id,
    });
    return;
  }
  await createOAuthTicket(res, { type: 'login', provider: providerName, userId: user.id });
}

function oauthCallback(providerName) {
  return async (req, res) => {
    try {
      const source = providerName === 'apple' ? req.body || {} : req.query || {};
      const state = String(source.state || '');
      const savedState = state ? await oauthStates().findOneAndDelete({ provider: providerName, state }) : null;
      if (source.error) {
        return redirectOAuthError(res, 'cancelled');
      }
      if (!savedState || new Date(savedState.expiresAt).getTime() <= Date.now()) {
        return redirectOAuthError(res, 'invalid_state');
      }
      if (!source.code) return redirectOAuthError(res, 'failed');

      const provider = getOAuthProvider(providerName);
      const idToken = await exchangeOAuthCode(providerName, provider, String(source.code), savedState.codeVerifier);
      const identity = await verifyOAuthIdentity(providerName, provider, idToken, savedState.nonce, source.user);
      await handleOAuthIdentity(providerName, provider, identity, res);
      res.set('Cache-Control', 'no-store');
      res.set('Referrer-Policy', 'no-referrer');
      res.redirect(new URL('/?oauth=complete', config.APP_BASE_URL).toString());
    } catch (error) {
      console.error(`[auth] ${providerName} OAuth callback failed: ${error.message}`);
      redirectOAuthError(res, error.code === 'oauth_suspended' ? 'suspended' : 'failed');
    }
  };
}

async function loginResponse(user, via) {
  await users().updateOne({ id: user.id }, { $set: { lastLogin: Date.now() } });
  await logEvent(user, 'login', `Signed in with ${via}`);
  return { token: signToken(user), user: publicUser({ ...user, lastLogin: Date.now() }), policy: await getPolicy() };
}

// Step 1 of email sign-in. Kept for older pages, but it never looks the address up: the answer is
// the same whether or not an account exists, so nobody can use it to find registered emails.
router.post('/check-email', (req, res) => {
  const email = normEmail(req.body && req.body.email);
  if (!EMAIL_RE.test(email))
    return res.status(400).json({ error: 'validation', message: 'Enter a valid email address.' });
  res.json({ exists: true, email, provider: 'email' });
});

router.post(
  '/login',
  ah(async (req, res) => {
    const email = normEmail(req.body && req.body.email);
    const password = String((req.body && req.body.password) || '');
    if (!EMAIL_RE.test(email) || !password) {
      return res.status(400).json({ error: 'validation', message: 'Email and password are required.' });
    }
    const a = attempts.get(email) || { count: 0, lockUntil: 0 };
    if (a.lockUntil > Date.now()) {
      return res.status(423).json({
        error: 'locked',
        message: 'Too many failed attempts.',
        retryAfter: Math.ceil((a.lockUntil - Date.now()) / 1000),
      });
    }
    if (Buffer.byteLength(password, 'utf8') > 1024) {
      return res.status(400).json({ error: 'validation', message: 'Email and password are required.' });
    }
    const user = await users().findOne({ email });
    const hash = user && user.passwordHash ? user.passwordHash : DUMMY_HASH;
    const ok = (await bcrypt.compare(password, hash)) && hash !== DUMMY_HASH;
    if (!ok) {
      a.count += 1;
      a.ts = Date.now();
      pruneAttempts();
      await logEvent(email, 'login_failed', 'Incorrect email or password');
      if (a.count >= MAX_ATTEMPTS) {
        attempts.set(email, { count: 0, lockUntil: Date.now() + LOCK_MS, ts: Date.now() });
        return res
          .status(423)
          .json({ error: 'locked', message: 'Too many failed attempts.', retryAfter: LOCK_MS / 1000 });
      }
      attempts.set(email, a);
      return res.status(401).json({
        error: 'invalid_credentials',
        message: 'Incorrect email or password.',
        remaining: MAX_ATTEMPTS - a.count,
      });
    }
    attempts.delete(email);
    if (user.status !== 'active') {
      await logEvent(user, 'login_blocked', `${user.email} via Email`);
      return res
        .status(403)
        .json({ error: 'suspended', message: 'This account is suspended. Contact your administrator.' });
    }
    res.json(await loginResponse(user, 'Email'));
  }),
);

// Self-service sign-up. New accounts always get the "user" role; only an admin can change it.
router.post(
  '/register',
  ah(async (req, res) => {
    if (!ALLOW_SIGNUP) {
      return res
        .status(403)
        .json({ error: 'signup_disabled', message: 'Sign-up is turned off. Ask an admin to create your account.' });
    }
    const b = req.body || {};
    const name = String(b.name || '').trim();
    const email = normEmail(b.email);
    const password = String(b.password || '');

    const fields = {};
    if (!name) fields.name = 'Full name is required';
    else if (name.length < 2 || name.length > 60) fields.name = 'Name must be 2 to 60 characters';
    if (!email) fields.email = 'Email is required';
    else if (!EMAIL_RE.test(email)) fields.email = 'Enter a valid email address';
    else if (await users().findOne({ email }))
      fields.email = 'An account with this email already exists. Sign in instead.';
    if (!password) fields.password = 'Password is required';
    else {
      const weak = passwordProblem(password, { email, name });
      if (weak) fields.password = weak;
    }
    if (Object.keys(fields).length) {
      return res.status(400).json({ error: 'validation', message: 'Check the highlighted fields.', fields });
    }

    const user = {
      id: rid('u'),
      name,
      email,
      role: 'user', // never taken from the request, so nobody can sign themselves up as admin
      provider: 'email',
      status: 'active',
      passwordHash: await bcrypt.hash(password, BCRYPT_ROUNDS),
      createdAt: Date.now(),
      lastLogin: null,
    };
    try {
      await users().insertOne(user);
    } catch (e) {
      if (e && e.code === 11000) {
        return res.status(400).json({
          error: 'validation',
          message: 'Check the highlighted fields.',
          fields: { email: 'An account with this email already exists. Sign in instead.' },
        });
      }
      throw e;
    }
    await logEvent(user, 'user_registered', `${email} created an account`);
    res.status(201).json(await loginResponse(user, 'Email'));
  }),
);
// True when every credential the provider needs is set on the server.
function oauthConfigured(providerName) {
  const provider = getOAuthProvider(providerName);
  if (!provider) return false;
  const required =
    providerName === 'google' ? ['clientId', 'clientSecret'] : ['clientId', 'teamId', 'keyId', 'privateKey'];
  return required.every((key) => !!provider[key]);
}

// Which social sign-in buttons the sign-in page should show.
router.get('/providers', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ google: oauthConfigured('google'), apple: oauthConfigured('apple') });
});

router.get(
  '/oauth/:provider/start',
  ah(async (req, res) => {
    const providerName = req.params.provider;
    const provider = getOAuthProvider(providerName);
    if (!provider) return res.status(404).json({ error: 'oauth_provider', message: 'Unknown sign-in provider.' });
    if (!oauthConfigured(providerName)) {
      return res.status(503).json({
        error: 'oauth_not_configured',
        message: `${providerName === 'google' ? 'Google' : 'Apple'} sign-in is not configured on this server.`,
      });
    }

    await ensureOAuthIndexes();
    const state = crypto.randomBytes(32).toString('base64url');
    const nonce = crypto.randomBytes(32).toString('base64url');
    const codeVerifier = crypto.randomBytes(32).toString('base64url');
    const codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url');
    await oauthStates().insertOne({
      provider: providerName,
      state,
      nonce,
      codeVerifier,
      createdAt: new Date(),
      expiresAt: new Date(Date.now() + OAUTH_STATE_TTL),
    });

    const url = new URL(provider.authorizeUrl);
    url.search = new URLSearchParams({
      client_id: provider.clientId,
      redirect_uri: provider.redirectUri,
      response_type: 'code',
      scope: providerName === 'google' ? 'openid email profile' : 'openid email name',
      state,
      nonce,
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
      ...(providerName === 'google' ? { prompt: 'select_account' } : { response_mode: 'form_post' }),
    }).toString();
    res.set('Cache-Control', 'no-store');
    res.json({ authorizationUrl: url.toString() });
  }),
);

router.get('/oauth/google/callback', oauthCallback('google'));
router.post('/oauth/apple/callback', express.urlencoded({ extended: false }), oauthCallback('apple'));

router.get(
  '/oauth/pending',
  ah(async (req, res) => {
    const ticketValue = oauthCookieValue(req);
    const ticket = ticketValue ? await oauthTickets().findOne({ ticket: ticketValue }) : null;
    if (!ticket || new Date(ticket.expiresAt).getTime() <= Date.now()) {
      clearOAuthCookie(res);
      return res
        .status(401)
        .json({ error: 'oauth_ticket_expired', message: 'Your sign-in session expired. Try again.' });
    }
    res.set('Cache-Control', 'no-store');
    if (ticket.type === 'login') return res.json({ type: 'login', provider: ticket.provider });
    if (ticket.type !== 'signup') {
      clearOAuthCookie(res);
      return res
        .status(401)
        .json({ error: 'oauth_ticket_invalid', message: 'Your sign-in session is invalid. Try again.' });
    }
    if (!ALLOW_SIGNUP) {
      clearOAuthCookie(res);
      return res.status(403).json({ error: 'signup_disabled', message: 'Account creation is turned off.' });
    }
    res.json({
      type: 'signup',
      profile: { name: ticket.name, email: ticket.email, provider: ticket.provider },
    });
  }),
);

router.post(
  '/oauth/exchange',
  requireOAuthOrigin,
  ah(async (req, res) => {
    const ticketValue = oauthCookieValue(req);
    const ticket = ticketValue ? await oauthTickets().findOneAndDelete({ ticket: ticketValue, type: 'login' }) : null;
    clearOAuthCookie(res);
    if (!ticket || new Date(ticket.expiresAt).getTime() <= Date.now()) {
      return res
        .status(401)
        .json({ error: 'oauth_ticket_expired', message: 'Your sign-in session expired. Try again.' });
    }
    const user = await users().findOne({ id: ticket.userId });
    if (!user || user.status !== 'active') {
      return res
        .status(403)
        .json({ error: 'suspended', message: 'This account is unavailable. Contact an administrator.' });
    }
    res.json(await loginResponse(user, ticket.provider === 'google' ? 'Google' : 'Apple'));
  }),
);

router.post(
  '/oauth/complete',
  requireOAuthOrigin,
  ah(async (req, res) => {
    if (!ALLOW_SIGNUP) {
      clearOAuthCookie(res);
      return res.status(403).json({ error: 'signup_disabled', message: 'Account creation is turned off.' });
    }
    const ticketValue = oauthCookieValue(req);
    const ticket = ticketValue ? await oauthTickets().findOne({ ticket: ticketValue, type: 'signup' }) : null;
    if (!ticket || new Date(ticket.expiresAt).getTime() <= Date.now()) {
      clearOAuthCookie(res);
      return res
        .status(401)
        .json({ error: 'oauth_ticket_expired', message: 'Your sign-in session expired. Try again.' });
    }

    const body = req.body || {};
    const name = String(body.name || '').trim();
    const password = String(body.password || '');
    const confirmation = String(body.confirmPassword || '');
    const fields = {};
    if (name.length < 2 || name.length > 60) fields.name = 'Name must be 2 to 60 characters';
    const weak = passwordProblem(password, { email: ticket.email, name });
    if (weak) fields.password = weak;
    if (password !== confirmation) fields.confirmPassword = 'Passwords do not match';
    if (Object.keys(fields).length) {
      return res.status(400).json({ error: 'validation', message: 'Check the highlighted fields.', fields });
    }

    const claimed = await oauthTickets().findOneAndDelete({ ticket: ticketValue, type: 'signup' });
    if (!claimed || new Date(claimed.expiresAt).getTime() <= Date.now()) {
      clearOAuthCookie(res);
      return res
        .status(401)
        .json({ error: 'oauth_ticket_expired', message: 'Your sign-in session expired. Try again.' });
    }
    clearOAuthCookie(res);
    const provider = getOAuthProvider(claimed.provider);
    if (!provider) return res.status(400).json({ error: 'oauth_provider', message: 'Unknown sign-in provider.' });

    let user = claimed.userId
      ? await users().findOne({ id: claimed.userId })
      : await users().findOne({ email: claimed.email });
    const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
    if (user) {
      if (user.status !== 'active') {
        return res
          .status(403)
          .json({ error: 'suspended', message: 'This account is unavailable. Contact an administrator.' });
      }
      if (user[provider.subjectField] && user[provider.subjectField] !== claimed.subject) {
        return res
          .status(409)
          .json({ error: 'oauth_link_conflict', message: 'This provider account is linked elsewhere.' });
      }
      const updates = { [provider.subjectField]: claimed.subject };
      if (!user.passwordHash) {
        updates.name = name;
        updates.provider = 'email';
        updates.passwordHash = passwordHash;
      }
      await users().updateOne({ id: user.id }, { $set: updates });
      user = await users().findOne({ id: user.id });
      await logEvent(user, 'oauth_linked', `${claimed.provider} account linked`);
    } else {
      user = {
        id: rid('u'),
        name,
        email: claimed.email,
        role: 'user',
        provider: 'email',
        status: 'active',
        passwordHash,
        [provider.subjectField]: claimed.subject,
        createdAt: Date.now(),
        lastLogin: null,
      };
      try {
        await users().insertOne(user);
      } catch (error) {
        if (error && error.code === 11000) {
          return res.status(409).json({
            error: 'email_exists',
            message: 'An account with this email was just created. Sign in with email, then try the provider again.',
          });
        }
        throw error;
      }
      await logEvent(user, 'user_registered', `${user.email} created an account with ${claimed.provider}`);
    }
    res.status(201).json(await loginResponse(user, claimed.provider === 'google' ? 'Google' : 'Apple'));
  }),
);

router.get(
  '/me',
  requireAuth,
  ah(async (req, res) => {
    res.json({ user: publicUser(req.user), policy: await getPolicy() });
  }),
);

// Chats are kept in each user's browser; the browser reports how many there are so the admin
// Users list can show the number for every user, not only for chats in the admin's own browser.
router.put(
  '/me/chat-count',
  requireAuth,
  ah(async (req, res) => {
    const count = Number(req.body && req.body.count);
    if (!Number.isInteger(count) || count < 0 || count > 100000)
      return res.status(400).json({ error: 'validation', message: 'Chat count must be a whole number.' });
    if (req.user.chatCount !== count) await users().updateOne({ id: req.user.id }, { $set: { chatCount: count } });
    res.json({ ok: true, chatCount: count });
  }),
);

// Events the browser reports (everything else is logged by the server itself).
// Actions done in the browser (agents, documents, exports) that the browser reports for the audit log.
const BROWSER_EVENTS = [
  'logout',
  'agent_created',
  'agent_updated',
  'agent_deleted',
  'doc_uploaded',
  'doc_added',
  'db_exported',
  'briefing_generated',
];
router.post(
  '/event',
  requireAuth,
  ah(async (req, res) => {
    const action = String((req.body && req.body.action) || '');
    if (!BROWSER_EVENTS.includes(action))
      return res.status(400).json({ error: 'validation', message: 'Unknown event.' });
    // Only admins can export the ERP data, so only they can report an export.
    if (action === 'db_exported' && req.user.role !== 'admin')
      return res.status(403).json({ error: 'forbidden', message: 'Only admins can export ERP data.' });
    await logEvent(req.user, action, String(req.body.detail || '').slice(0, 500));
    // Signing out ends the session on the server too, so a copied token stops working.
    if (action === 'logout') await revokeSessions(req.user.id);
    res.json({ ok: true });
  }),
);

module.exports = router;
