// Central configuration. Values come from environment variables (see .env.example).
require('dotenv').config();

const config = {
  PORT: Number(process.env.PORT) || 3000,
  MONGODB_URI: process.env.MONGODB_URI || 'mongodb://localhost:27017',
  MONGODB_DB: process.env.MONGODB_DB || 'erp_copilot',
  JWT_SECRET: process.env.JWT_SECRET || 'change-me-in-dotenv',
  JWT_EXPIRES_IN: process.env.JWT_EXPIRES_IN || '12h',
  // RENDER_EXTERNAL_URL is set automatically by Render (e.g. https://your-app.onrender.com).
  APP_BASE_URL: (
    process.env.APP_BASE_URL ||
    process.env.RENDER_EXTERNAL_URL ||
    `http://localhost:${Number(process.env.PORT) || 3000}`
  ).replace(/\/+$/, ''),
  GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID || '',
  GOOGLE_CLIENT_SECRET: process.env.GOOGLE_CLIENT_SECRET || '',
  APPLE_CLIENT_ID: process.env.APPLE_CLIENT_ID || '',
  APPLE_TEAM_ID: process.env.APPLE_TEAM_ID || '',
  APPLE_KEY_ID: process.env.APPLE_KEY_ID || '',
  APPLE_PRIVATE_KEY: process.env.APPLE_PRIVATE_KEY || '',
  // Nova Live (AI answers) from an open-source LLM via any OpenAI-compatible endpoint.
  // Default: Groq's free tier running OpenAI's open-weight gpt-oss-120b (Apache 2.0). For Ollama on your own machine use
  // AI_BASE_URL=http://localhost:11434/v1, AI_MODEL=llama3.1 and no key.
  AI_BASE_URL: process.env.AI_BASE_URL || 'https://api.groq.com/openai/v1',
  AI_API_KEY: process.env.AI_API_KEY || '',
  AI_MODEL: process.env.AI_MODEL || 'openai/gpt-oss-120b',
  // Live web search for current facts (weather, news, prices). auto = on for Groq gpt-oss models; on | off to force.
  AI_WEB_SEARCH: (process.env.AI_WEB_SEARCH || 'auto').toLowerCase(),
  // Lets visitors create their own account (always with the User role).
  ALLOW_SIGNUP: (process.env.ALLOW_SIGNUP || 'true') === 'true',
};

// Production = NODE_ENV=production or running on Render (which sets RENDER=true).
config.IS_PROD = process.env.NODE_ENV === 'production' || !!process.env.RENDER;

// Demo accounts (admin@demo.com / Admin@123 …) have published passwords. They are on for local
// development and OFF in production unless DEMO_ACCOUNTS=true is set explicitly.
config.DEMO_ACCOUNTS = process.env.DEMO_ACCOUNTS ? process.env.DEMO_ACCOUNTS === 'true' : !config.IS_PROD;

// The first real administrator. Created on start-up if no user has this email yet.
config.ADMIN_EMAIL = String(process.env.ADMIN_EMAIL || '')
  .trim()
  .toLowerCase();
config.ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
config.ADMIN_NAME = process.env.ADMIN_NAME || 'Administrator';

// Requests per IP: sign-in style endpoints per 15 minutes, all API calls per minute.
config.AUTH_RATE_LIMIT = Number(process.env.AUTH_RATE_LIMIT) || 30;
config.API_RATE_LIMIT = Number(process.env.API_RATE_LIMIT) || 600;
// Creating users and resetting passwords hash a password each time (slow by design), so a burst
// can exhaust the server. Requests per admin per minute for those two actions.
config.USER_WRITE_RATE_LIMIT = Number(process.env.USER_WRITE_RATE_LIMIT) || 20;

// Number of reverse proxies in front of the app (Render: 1). Needed so rate limits see the real client IP.
// Defaults to 1 in production and 0 (trust nothing) locally.
config.TRUST_PROXY =
  process.env.TRUST_PROXY !== undefined ? Number(process.env.TRUST_PROXY) || 0 : config.IS_PROD ? 1 : 0;

const KNOWN_PLACEHOLDERS = ['change-me-in-dotenv', 'replace-with-a-long-random-string', 'please-change-this-secret'];
const weakSecret = KNOWN_PLACEHOLDERS.includes(config.JWT_SECRET) || config.JWT_SECRET.length < 32;
if (weakSecret && config.IS_PROD) {
  // A guessable secret lets anyone forge admin tokens, so refuse to start.
  throw new Error('JWT_SECRET must be set to a random value of at least 32 characters in production.');
}
if (weakSecret) console.warn('[config] JWT_SECRET is weak or unset. Set a long random value in .env before deploying.');

module.exports = config;
